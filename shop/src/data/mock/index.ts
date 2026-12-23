/**
 * Mock API layer.
 *
 * Serves the storefront's read-only endpoints from a static JSON snapshot of
 * the (former) Laravel database, so the shop can be built and viewed without a
 * running backend. Data lives in ./snapshot and is generated from the backend's
 * SQL dumps via `node scripts/generate-mock-data.mjs`.
 *
 * Writes (login, orders, payments, reviews...) are NOT mocked - those requests
 * fall through to the real HttpClient/axios.
 */
import productsData from './snapshot/products.json';
import categoriesData from './snapshot/categories.json';
import tagsData from './snapshot/tags.json';
import typesData from './snapshot/types.json';
import shopsData from './snapshot/shops.json';
import settingsData from './snapshot/settings.json';
import becomeSellerData from './snapshot/become-seller.json';

/* eslint-disable @typescript-eslint/no-explicit-any */
const products = productsData as any[];
const categories = categoriesData as any[];
const tags = tagsData as any[];
const types = typesData as any[];
const shops = shopsData as any[];
const settings = settingsData as any;
const becomeSeller = becomeSellerData as any;

/**
 * Enabled by default so the storefront renders real-looking data out of the
 * box. Set NEXT_PUBLIC_USE_MOCK_API=false to talk to a live backend instead.
 */
export const USE_MOCK_API = process.env.NEXT_PUBLIC_USE_MOCK_API !== 'false';

type Params = Record<string, any>;

export interface MockResponse {
  matched: boolean;
  data?: any;
  notFound?: boolean;
}

function paginate<T>(items: T[], params: Params = {}) {
  const total = items.length;
  const limit =
    Number(params.limit) > 0 ? Number(params.limit) : Math.max(total, 1);
  const lastPage = Math.max(1, Math.ceil(total / limit));
  const currentPage = Math.min(Math.max(Number(params.page) || 1, 1), lastPage);
  const start = (currentPage - 1) * limit;
  const data = items.slice(start, start + limit);
  return {
    data,
    total,
    per_page: limit,
    current_page: currentPage,
    last_page: lastPage,
    first_page_url: '',
    last_page_url: '',
    next_page_url: null,
    prev_page_url: null,
    path: '',
    from: data.length ? start + 1 : 0,
    to: data.length ? start + data.length : 0,
    links: [],
  };
}

/** Parses the `key:value;key:value` search string built by HttpClient. */
function parseSearch(search?: string): Params {
  const out: Params = {};
  if (!search) return out;
  search.split(';').forEach((chunk) => {
    const idx = chunk.indexOf(':');
    if (idx === -1) return;
    out[chunk.slice(0, idx)] = chunk.slice(idx + 1);
  });
  return out;
}

function splitList(value: unknown): string[] {
  return String(value || '')
    .split(',')
    .map((v) => v.trim())
    .filter(Boolean);
}

function filterProducts(params: Params) {
  const search = parseSearch(params.search);
  let list = products.slice();

  const categorySlugs = splitList(search['categories.slug'] || params.categories);
  const tagSlugs = splitList(search['tags.slug'] || params.tags);
  const shopId = search['shop_id'] || params.shop_id;
  const name = search['name'] || params.name;
  const price = search['price'] || params.price;

  if (categorySlugs.length) {
    list = list.filter((p) =>
      (p.categories || []).some((c: any) => categorySlugs.includes(c.slug))
    );
  }
  if (tagSlugs.length) {
    list = list.filter((p) =>
      (p.tags || []).some((t: any) => tagSlugs.includes(t.slug))
    );
  }
  if (shopId) {
    list = list.filter((p) => String(p.shop_id) === String(shopId));
  }
  if (name) {
    const q = String(name).toLowerCase();
    list = list.filter((p) => String(p.name).toLowerCase().includes(q));
  }
  if (price) {
    const [min, max] = splitList(price).map((v) => Number(v));
    list = list.filter((p) => {
      const value = p.sale_price ?? p.price;
      if (!Number.isNaN(min) && value < min) return false;
      if (max !== undefined && !Number.isNaN(max) && value > max) return false;
      return true;
    });
  }

  const orderBy = params.orderBy || 'updated_at';
  const direction =
    String(params.sortedBy || 'ASC').toUpperCase() === 'DESC' ? -1 : 1;
  list.sort((a, b) => {
    if (a[orderBy] === b[orderBy]) return 0;
    return a[orderBy] > b[orderBy] ? direction : -direction;
  });

  return list;
}

/**
 * Resolves a GET request against the snapshot. Returns `matched: false` when
 * the URL isn't a mocked endpoint so the caller can fall back to axios.
 */
export function getMockData(url: string, params: Params = {}): MockResponse {
  const raw = String(url || '').split('?')[0];
  // Some endpoints are declared without a leading slash (e.g. "became-seller",
  // "terms-and-conditions"); normalise so matching is consistent.
  const path = raw.startsWith('/') ? raw : `/${raw}`;

  /* ---- products ---- */
  if (path === '/products') {
    return { matched: true, data: paginate(filterProducts(params), params) };
  }
  if (path.startsWith('/products/')) {
    const slug = decodeURIComponent(path.slice('/products/'.length));
    const product = products.find((p) => p.slug === slug);
    return product
      ? { matched: true, data: product }
      : { matched: true, data: null, notFound: true };
  }
  if (path === '/popular-products') {
    const limit = Number(params.limit) > 0 ? Number(params.limit) : 12;
    return { matched: true, data: products.slice(0, limit) };
  }

  /* ---- categories / tags / types ---- */
  if (path === '/categories') {
    return { matched: true, data: paginate(categories, params) };
  }
  if (path === '/tags') {
    return { matched: true, data: paginate(tags, params) };
  }
  if (path.startsWith('/tags/')) {
    const slug = decodeURIComponent(path.slice('/tags/'.length));
    const tag = tags.find((t) => t.slug === slug);
    return tag
      ? { matched: true, data: tag }
      : { matched: true, data: null, notFound: true };
  }
  if (path === '/types') {
    return { matched: true, data: types };
  }

  /* ---- shops ---- */
  if (path === '/top-shops') {
    const search = parseSearch(params.search);
    let list = shops.filter((s) => Number(s.is_active) === 1);
    if (search.name) {
      const q = String(search.name).toLowerCase();
      list = list.filter((s) => String(s.name).toLowerCase().includes(q));
    }
    list = list
      .slice()
      .sort((a, b) => (b.products_count || 0) - (a.products_count || 0));
    return { matched: true, data: paginate(list, params) };
  }
  if (path === '/shops') {
    let list = shops.slice();
    if (params.is_active !== undefined && params.is_active !== '') {
      list = list.filter(
        (s) => Number(s.is_active) === Number(params.is_active)
      );
    }
    const search = parseSearch(params.search);
    if (search.name) {
      const q = String(search.name).toLowerCase();
      list = list.filter((s) => String(s.name).toLowerCase().includes(q));
    }
    return { matched: true, data: paginate(list, params) };
  }
  if (path.startsWith('/shops/')) {
    const slug = decodeURIComponent(path.slice('/shops/'.length));
    const shop = shops.find((s) => s.slug === slug);
    return shop
      ? { matched: true, data: shop }
      : { matched: true, data: null, notFound: true };
  }

  /* ---- settings / misc pages ---- */
  if (path === '/settings') {
    return { matched: true, data: settings };
  }
  if (path === '/faqs' || path === '/terms-and-conditions') {
    return { matched: true, data: paginate([], params) };
  }
  if (path === 'became-seller' || path === '/became-seller') {
    return { matched: true, data: becomeSeller };
  }
  if (path === '/reviews' || path === '/questions' || path === '/feedbacks') {
    return { matched: true, data: paginate([], params) };
  }

  return { matched: false };
}
