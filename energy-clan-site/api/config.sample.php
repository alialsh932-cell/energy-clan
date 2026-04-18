<?php
/**
 * الإعدادات الافتراضية. يمكنك نسخ الملف إلى config.php وتعديله.
 * متغيرات البيئة (مثلاً في Docker): ENERGY_DB_HOST، ENERGY_DB_PORT، ENERGY_DB_NAME، ENERGY_DB_USER، ENERGY_DB_PASS
 */
return [
    'db' => [
        'host' => getenv('ENERGY_DB_HOST') !== false && getenv('ENERGY_DB_HOST') !== ''
            ? getenv('ENERGY_DB_HOST')
            : '127.0.0.1',
        'port' => (int)(getenv('ENERGY_DB_PORT') !== false && getenv('ENERGY_DB_PORT') !== ''
            ? getenv('ENERGY_DB_PORT')
            : 3306),
        'name' => getenv('ENERGY_DB_NAME') !== false && getenv('ENERGY_DB_NAME') !== ''
            ? getenv('ENERGY_DB_NAME')
            : 'energy_clan',
        'user' => getenv('ENERGY_DB_USER') !== false && getenv('ENERGY_DB_USER') !== ''
            ? getenv('ENERGY_DB_USER')
            : 'root',
        'pass' => getenv('ENERGY_DB_PASS') !== false ? getenv('ENERGY_DB_PASS') : '',
        'charset' => 'utf8mb4',
    ],
    'pinned_founder_username' => getenv('ENERGY_PINNED_FOUNDER') !== false && getenv('ENERGY_PINNED_FOUNDER') !== ''
        ? strtolower((string)getenv('ENERGY_PINNED_FOUNDER'))
        : 'ali',
];
