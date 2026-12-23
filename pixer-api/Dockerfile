FROM php:8.2-cli
RUN apt-get update && apt-get install -y git unzip libpng-dev libicu-dev libzip-dev \
 && docker-php-ext-install pdo_mysql exif gd intl zip bcmath
COPY --from=composer:2 /usr/bin/composer /usr/bin/composer
WORKDIR /app
COPY . .
RUN composer install --no-dev --optimize-autoloader --no-scripts
CMD php artisan package:discover && php artisan storage:link; php artisan serve --host=0.0.0.0 --port=${PORT:-10000}
