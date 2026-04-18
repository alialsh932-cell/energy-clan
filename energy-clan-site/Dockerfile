FROM php:8.2-apache

RUN docker-php-ext-install pdo_mysql

# السماح بملفات htaccess إن لزم
RUN a2enmod rewrite

COPY . /var/www/html/
