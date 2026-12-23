/**
 * Generates static JSON snapshots (used by the shop's mock API layer) from the
 * SQL dumps that ship with the Laravel backend (pixer-api/public/sql).
 *
 * Run: node scripts/generate-mock-data.mjs
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SQL_DIR = path.resolve(__dirname, '../../pixer-api/public/sql');
const OUT_DIR = path.resolve(__dirname, '../src/data/mock/snapshot');

/* ------------------------------------------------------------------ */
/* SQL parsing                                                         */
/* ------------------------------------------------------------------ */

function unescapeSqlString(value) {
  let out = '';
  for (let i = 0; i < value.length; i++) {
    const ch = value[i];
    if (ch !== '\\') {
      out += ch;
      continue;
    }
    const next = value[i + 1];
    switch (next) {
      case '\\':
        out += '\\';
        i++;
        break;
      case "'":
        out += "'";
        i++;
        break;
      case '"':
        out += '"';
        i++;
        break;
      case 'n':
        out += '\n';
        i++;
        break;
      case 'r':
        out += '\r';
        i++;
        break;
      case 't':
        out += '\t';
        i++;
        break;
      case '0':
        out += '\0';
        i++;
        break;
      default:
        // Unknown escape (e.g. \/ \u2014) -> keep the backslash as-is so the
        // resulting value stays valid JSON.
        out += '\\';
        break;
    }
  }
  return out;
}

function parseTuples(body) {
  const rows = [];
  let i = 0;
  const n = body.length;

  while (i < n) {
    while (i < n && body[i] !== '(') i++;
    if (i >= n) break;
    i++; // skip '('

    const row = [];
    let field = '';
    let quoted = false;
    let inStr = false;
    let end = false;

    while (i < n && !end) {
      const ch = body[i];
      if (inStr) {
        if (ch === '\\') {
          field += unescapeSqlString(body.slice(i, i + 2));
          i += 2;
        } else if (ch === "'") {
          inStr = false;
          i++;
        } else {
          field += ch;
          i++;
        }
      } else if (ch === "'") {
        inStr = true;
        quoted = true;
        i++;
      } else if (ch === ',') {
        row.push(cast(field, quoted));
        field = '';
        quoted = false;
        i++;
      } else if (ch === ')') {
        row.push(cast(field, quoted));
        i++;
        end = true;
      } else if (ch === ' ' || ch === '\n' || ch === '\r' || ch === '\t') {
        // Separator/indentation whitespace lives outside the quoted value and
        // must not leak into the field (e.g. the space in ",\n  'value'").
        i++;
      } else {
        field += ch;
        i++;
      }
    }
    rows.push(row);
  }
  return rows;
}

function cast(raw, quoted) {
  if (quoted) return raw;
  const token = raw.trim();
  if (token === '' || token.toUpperCase() === 'NULL') return null;
  if (/^-?\d+$/.test(token)) return parseInt(token, 10);
  if (/^-?\d*\.\d+$/.test(token)) return parseFloat(token);
  return token;
}

function parseSqlFile(file) {
  const full = path.join(SQL_DIR, file);
  if (!fs.existsSync(full)) return { columns: [], rows: [] };
  const sql = fs.readFileSync(full, 'utf8');

  const match = sql.match(
    /INSERT\s+INTO\s+`[^`]+`\s*\(([\s\S]*?)\)\s*VALUES\s*([\s\S]*)/i
  );
  if (!match) return { columns: [], rows: [] };

  const columns = match[1]
    .split(',')
    .map((c) => c.replace(/[`\s]/g, ''))
    .filter(Boolean);

  const tuples = parseTuples(match[2]);
  if (process.env.DEBUG_SQL) {
    console.error(
      `[debug] ${file}: columns=${columns.length} tuples=${tuples.length} lengths=${[
        ...new Set(tuples.map((t) => t.length)),
      ].join(',')}`
    );
  }
  const rows = tuples
    .filter((t) => t.length === columns.length)
    .map((t) => Object.fromEntries(columns.map((col, idx) => [col, t[idx]])));

  return { columns, rows };
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

function parseJson(value, fallback) {
  if (value === null || value === undefined) return fallback;
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  if (!trimmed || trimmed === '[]' || trimmed === 'null') return fallback;
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return fallback;
  try {
    return JSON.parse(trimmed);
  } catch {
    return fallback;
  }
}

function attachment(media) {
  const parsed = parseJson(media, null);
  if (!parsed || typeof parsed !== 'object') return null;
  return {
    id: parsed.id ?? null,
    original: parsed.original ?? null,
    thumbnail: parsed.thumbnail ?? parsed.original ?? null,
  };
}

const table = (file) => parseSqlFile(file).rows;

/* ------------------------------------------------------------------ */
/* Build snapshot                                                      */
/* ------------------------------------------------------------------ */

fs.mkdirSync(OUT_DIR, { recursive: true });

const users = table('users.sql');
const profiles = table('user_profiles.sql');
const shopsRaw = table('shops.sql');
const categoriesRaw = table('categories.sql');
const categoryProductRaw = table('category_product.sql');
const productsRaw = table('products.sql');
const productTagRaw = table('product_tag.sql');
const tagsRaw = table('tags.sql');
const typesRaw = table('types.sql');
const reviewsRaw = table('reviews.sql');
const settingsRaw = table('settings.sql');
const becameSellersRaw = table('became_sellers.sql');
const commissionsRaw = table('commissions.sql');

const profileByCustomer = new Map(profiles.map((p) => [Number(p.customer_id), p]));

const buildOwner = (ownerId) => {
  const user = users.find((u) => Number(u.id) === Number(ownerId));
  if (!user) return null;
  const profile = profileByCustomer.get(Number(user.id));
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    profile: {
      id: profile?.id ?? null,
      bio: profile?.bio ?? null,
      contact: profile?.contact ?? null,
      avatar: attachment(profile?.avatar),
    },
  };
};

/* --- tags --- */
const tags = tagsRaw
  .filter((t) => t.deleted_at === null)
  .map((t) => ({
    id: t.id,
    name: t.name,
    slug: t.slug,
    icon: t.icon ?? null,
    image: attachment(t.image),
    details: t.details ?? null,
    type_id: t.type_id ?? null,
    language: 'en',
    translated_languages: [],
  }));
const tagById = new Map(tags.map((t) => [Number(t.id), t]));

/* --- categories --- */
const productsCountByCategory = new Map();
categoryProductRaw.forEach((cp) => {
  const key = Number(cp.category_id);
  productsCountByCategory.set(key, (productsCountByCategory.get(key) || 0) + 1);
});

const categories = categoriesRaw
  .filter((c) => c.deleted_at === null)
  .map((c) => ({
    id: c.id,
    name: c.name,
    slug: c.slug,
    icon: c.icon ?? null,
    image: attachment(c.image),
    details: c.details ?? null,
    parent: null,
    type_id: c.type_id ?? null,
    products_count: productsCountByCategory.get(Number(c.id)) || 0,
    language: 'en',
    translated_languages: [],
  }));
const categoryById = new Map(categories.map((c) => [Number(c.id), c]));

/* --- types --- */
const types = typesRaw.map((t) => ({
  id: t.id,
  name: t.name,
  slug: t.slug,
  icon: t.icon ?? null,
  settings: parseJson(t.settings, {}),
  promotional_sliders: attachment(t.promotional_sliders),
  banners: [],
  language: 'en',
  translated_languages: [],
}));
const typeById = new Map(types.map((t) => [Number(t.id), t]));

/* --- shops --- */
const productsByShop = new Map();
const shops = shopsRaw.map((s) => {
  const shop = {
    id: s.id,
    owner_id: s.owner_id,
    owner: buildOwner(s.owner_id),
    name: s.name,
    slug: s.slug,
    description: s.description,
    cover_image: attachment(s.cover_image),
    logo: attachment(s.logo),
    is_active: s.is_active,
    address: parseJson(s.address, {}),
    settings: parseJson(s.settings, {}),
    orders_count: 0,
    products_count: 0,
    created_at: s.created_at,
    updated_at: s.updated_at,
  };
  productsByShop.set(Number(s.id), shop);
  return shop;
});

/* --- reviews (ratings) --- */
const ratingsByProduct = new Map();
reviewsRaw
  .filter((r) => r.deleted_at === null)
  .forEach((r) => {
    const key = Number(r.product_id);
    const entry = ratingsByProduct.get(key) || { total: 0, sum: 0, counts: {} };
    const rating = Number(r.rating) || 0;
    entry.total += 1;
    entry.sum += rating;
    entry.counts[rating] = (entry.counts[rating] || 0) + 1;
    ratingsByProduct.set(key, entry);
  });

/* --- product relations --- */
const productTags = new Map();
productTagRaw.forEach((pt) => {
  const list = productTags.get(Number(pt.product_id)) || [];
  const tag = tagById.get(Number(pt.tag_id));
  if (tag) list.push(tag);
  productTags.set(Number(pt.product_id), list);
});

const productCategories = new Map();
categoryProductRaw.forEach((cp) => {
  const list = productCategories.get(Number(cp.product_id)) || [];
  const category = categoryById.get(Number(cp.category_id));
  if (category) list.push(category);
  productCategories.set(Number(cp.product_id), list);
});

/* --- products --- */
const products = productsRaw
  .filter((p) => p.deleted_at === null && p.status === 'publish')
  .map((p) => {
    const shop = productsByShop.get(Number(p.shop_id)) || null;
    const type = typeById.get(Number(p.type_id)) || null;
    const rating = ratingsByProduct.get(Number(p.id));
    const ratingCount = rating
      ? Object.entries(rating.counts).map(([value, total]) => ({
          rating: Number(value),
          total,
        }))
      : [];

    if (shop) shop.products_count += 1;

    return {
      id: p.id,
      name: p.name,
      slug: p.slug,
      description: p.description,
      price: Number(p.price) || 0,
      sale_price: p.sale_price === null ? null : Number(p.sale_price),
      min_price: p.min_price === null ? null : Number(p.min_price),
      max_price: p.max_price === null ? null : Number(p.max_price),
      sku: p.sku,
      image: attachment(p.image),
      gallery: parseJson(p.gallery, []).map((g) =>
        typeof g === 'object' ? attachment(g) : g
      ),
      video: p.video ?? null,
      preview_url: p.preview_url ?? null,
      quantity: p.quantity ?? 0,
      in_stock: p.in_stock ?? 0,
      is_digital: Number(p.is_digital) === 1,
      is_external: Number(p.is_external) === 1,
      external_product_url: p.external_product_url ?? null,
      external_product_button_text: p.external_product_button_text ?? null,
      status: p.status,
      product_type: p.product_type ?? 'simple',
      unit: p.unit ?? null,
      shop_id: p.shop_id,
      shop,
      type: type ? { id: type.id, name: type.name, slug: type.slug } : null,
      tags: productTags.get(Number(p.id)) || [],
      categories: productCategories.get(Number(p.id)) || [],
      orders_count: 0,
      total_downloads: 0,
      ratings: rating ? Math.round((rating.sum / rating.total) * 10) / 10 : 0,
      total_reviews: rating ? rating.total : 0,
      rating_count: ratingCount,
      my_review: [],
      language: 'en',
      created_at: p.created_at,
      updated_at: p.updated_at,
    };
  });

/* --- price band: keep every product between INR 4000 and 7000 --- */
const PRICE_FLOOR = 4000;
const PRICE_CEIL = 7000;
const sourcePrices = products
  .map((p) => p.price)
  .filter((v) => typeof v === 'number' && v > 0);
const sourceMin = sourcePrices.length ? Math.min(...sourcePrices) : 0;
const sourceMax = sourcePrices.length ? Math.max(...sourcePrices) : 1;
const sourceSpan = sourceMax - sourceMin || 1;
products.forEach((p) => {
  const ratio = Math.min(1, Math.max(0, (p.price - sourceMin) / sourceSpan));
  const price = Math.round(PRICE_FLOOR + ratio * (PRICE_CEIL - PRICE_FLOOR));
  p.price = price;
  p.min_price = price;
  p.max_price = price;
  p.sale_price = null;
});

/* --- settings (with the site title / currency the store was configured with) --- */
const settingsRow = settingsRaw[0] || {};
const settingsOptions = parseJson(settingsRow.options, {});
settingsOptions.siteTitle = 'DevNexus AI';
settingsOptions.currency = 'INR';
if (settingsOptions.isMultiCommissionRate === undefined) {
  settingsOptions.isMultiCommissionRate = false;
}

const settings = {
  id: settingsRow.id ?? 1,
  options: settingsOptions,
  created_at: settingsRow.created_at ?? null,
  updated_at: settingsRow.updated_at ?? null,
};

/* --- become seller --- */
const becameSellerRow = becameSellersRaw[0] || {};
const becomeSeller = {
  page_options: {
    id: becameSellerRow.id ?? 1,
    page_options: parseJson(becameSellerRow.page_options, {}),
    language: becameSellerRow.language ?? 'en',
    created_at: becameSellerRow.created_at ?? null,
    updated_at: becameSellerRow.updated_at ?? null,
  },
  commissions: commissionsRaw.map((c) => ({
    id: c.id,
    level: c.level,
    sub_level: c.sub_level,
    description: c.description,
    min_balance: c.min_balance,
    max_balance: c.max_balance,
    commission: Number(c.commission) || 0,
    image: attachment(c.image),
    language: c.language ?? 'en',
    created_at: c.created_at,
    updated_at: c.updated_at,
  })),
};

/* ------------------------------------------------------------------ */
/* Write                                                               */
/* ------------------------------------------------------------------ */

const write = (name, data) =>
  fs.writeFileSync(
    path.join(OUT_DIR, name),
    JSON.stringify(data, null, 2)
  );

write('products.json', products);
write('categories.json', categories);
write('tags.json', tags);
write('types.json', types);
write('shops.json', shops);
write('settings.json', settings);
write('become-seller.json', becomeSeller);

console.log(
  `Snapshot written to ${OUT_DIR}\n` +
    `  products: ${products.length}\n` +
    `  categories: ${categories.length}\n` +
    `  tags: ${tags.length}\n` +
    `  types: ${types.length}\n` +
    `  shops: ${shops.length}`
);
