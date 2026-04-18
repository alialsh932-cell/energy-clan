<?php
/** نسخ إلى config.php عند استخدام docker-compose (المضيف db كما في docker-compose.yml) */
return [
    'db' => [
        'host' => 'db',
        'port' => 3306,
        'name' => 'energy_clan',
        'user' => 'root',
        'pass' => 'energy_clan_root',
        'charset' => 'utf8mb4',
    ],
    'pinned_founder_username' => 'ali',
];
