<?php
/**
 * Energy Clan API — PHP + MySQL
 * GET  ?action=state
 * POST JSON: { "action": "login"|"register"|... , ...params }
 */
declare(strict_types=1);

header('Content-Type: application/json; charset=utf-8');

$configPath = __DIR__ . '/config.php';
if (!is_readable($configPath)) {
    $configPath = __DIR__ . '/config.sample.php';
}
if (!is_readable($configPath)) {
    http_response_code(503);
    echo json_encode(['ok' => false, 'error' => 'ملف الإعدادات api/config.php غير موجود.'], JSON_UNESCAPED_UNICODE);
    exit;
}

$config = require $configPath;
$db = $config['db'];
$PINNED = strtolower((string)($config['pinned_founder_username'] ?? 'ali'));

$dsn = sprintf(
    'mysql:host=%s;port=%d;dbname=%s;charset=%s',
    $db['host'],
    (int)$db['port'],
    $db['name'],
    $db['charset']
);

try {
    $pdo = new PDO($dsn, $db['user'], $db['pass'], [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
    ]);
} catch (Throwable $e) {
    http_response_code(503);
    echo json_encode(['ok' => false, 'error' => 'فشل الاتصال بقاعدة البيانات.'], JSON_UNESCAPED_UNICODE);
    exit;
}

session_set_cookie_params([
    'lifetime' => 0,
    'path' => '/',
    'secure' => (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off'),
    'httponly' => true,
    'samesite' => 'Lax',
]);
session_start();

function uid(): string
{
    $b = random_bytes(16);
    $b[6] = chr((ord($b[6]) & 0x0f) | 0x40);
    $b[8] = chr((ord($b[8]) & 0x3f) | 0x80);
    return vsprintf('%s%s-%s-%s-%s%s%s', str_split(bin2hex($b), 4));
}

function dt_to_iso(?string $dt): string
{
    if ($dt === null || $dt === '') {
        return '';
    }
    $d = DateTime::createFromFormat('Y-m-d H:i:s', $dt) ?: new DateTime($dt);
    return $d->format('c');
}

function iso_to_mysql(string $iso): string
{
    $d = new DateTime($iso);
    return $d->format('Y-m-d H:i:s');
}

function current_session(): ?array
{
    $aid = $_SESSION['account_id'] ?? null;
    $mid = $_SESSION['member_id'] ?? null;
    if ($aid && $mid) {
        return ['accountId' => $aid, 'memberId' => $mid];
    }
    return null;
}

function ensure_pinned_founder(PDO $pdo, string $pinnedUsername): void
{
    $st = $pdo->prepare('SELECT member_id FROM accounts WHERE LOWER(username) = ? LIMIT 1');
    $st->execute([$pinnedUsername]);
    $row = $st->fetch();
    if (!$row) {
        return;
    }
    $mid = $row['member_id'];
    $pdo->prepare('DELETE FROM member_ranks WHERE member_id = ?')->execute([$mid]);
    $pdo->prepare('INSERT INTO member_ranks (member_id, rank_name) VALUES (?, ?)')->execute([$mid, 'مؤسس الفريق']);
}

function member_is_admin(PDO $pdo, string $memberId): bool
{
    $st = $pdo->prepare(
        "SELECT 1 FROM member_ranks WHERE member_id = ? AND rank_name IN ('مؤسس الفريق','نائب الفريق') LIMIT 1"
    );
    $st->execute([$memberId]);
    return (bool)$st->fetchColumn();
}

function build_state(PDO $pdo, string $pinnedUsername): array
{
    ensure_pinned_founder($pdo, $pinnedUsername);

    $rankCatalog = [];
    foreach ($pdo->query('SELECT name FROM rank_catalog ORDER BY sort_order ASC, id ASC') as $r) {
        $rankCatalog[] = $r['name'];
    }

    $members = [];
    $mst = $pdo->query('SELECT id, name FROM members ORDER BY name ASC');
    foreach ($mst as $m) {
        $rst = $pdo->prepare('SELECT rank_name FROM member_ranks WHERE member_id = ? ORDER BY rank_name');
        $rst->execute([$m['id']]);
        $ranks = array_column($rst->fetchAll(), 'rank_name');
        $members[] = ['id' => $m['id'], 'name' => $m['name'], 'ranks' => $ranks];
    }

    $accounts = [];
    foreach ($pdo->query('SELECT id, username, member_id FROM accounts') as $a) {
        $accounts[] = [
            'id' => $a['id'],
            'username' => $a['username'],
            'memberId' => $a['member_id'],
        ];
    }

    $channels = [];
    foreach ($pdo->query('SELECT id, name, url FROM channels ORDER BY name') as $c) {
        $channels[] = ['id' => $c['id'], 'name' => $c['name'], 'url' => $c['url']];
    }

    $events = [];
    foreach ($pdo->query('SELECT id, title, when_dt, description FROM events ORDER BY when_dt DESC') as $e) {
        $events[] = [
            'id' => $e['id'],
            'title' => $e['title'],
            'when' => dt_to_iso($e['when_dt']),
            'desc' => $e['description'],
        ];
    }

    $announcements = [];
    foreach ($pdo->query('SELECT id, title, body, created_at FROM announcements ORDER BY created_at DESC') as $x) {
        $announcements[] = [
            'id' => $x['id'],
            'title' => $x['title'],
            'body' => $x['body'],
            'createdAt' => dt_to_iso($x['created_at']),
        ];
    }

    $tournament = null;
    $tst = $pdo->query('SELECT id, title, description, created_at FROM tournaments ORDER BY created_at DESC LIMIT 1');
    $trow = $tst->fetch();
    if ($trow) {
        $tournament = [
            'id' => $trow['id'],
            'title' => $trow['title'],
            'description' => $trow['description'],
            'createdAt' => dt_to_iso($trow['created_at']),
        ];
    }

    $tournamentApplications = [];
    $ast = $pdo->query(
        'SELECT id, tournament_id, member_id, member_name, status, created_at, decided_at FROM tournament_applications ORDER BY created_at DESC'
    );
    foreach ($ast as $a) {
        $tournamentApplications[] = [
            'id' => $a['id'],
            'tournamentId' => $a['tournament_id'],
            'memberId' => $a['member_id'],
            'memberName' => $a['member_name'],
            'status' => $a['status'],
            'createdAt' => dt_to_iso($a['created_at']),
            'decidedAt' => $a['decided_at'] ? dt_to_iso($a['decided_at']) : null,
        ];
    }

    $suggestions = [];
    foreach ($pdo->query('SELECT id, member_id, member_name, text, status, created_at FROM suggestions ORDER BY created_at DESC') as $s) {
        $suggestions[] = [
            'id' => $s['id'],
            'memberId' => $s['member_id'],
            'memberName' => $s['member_name'],
            'text' => $s['text'],
            'status' => $s['status'],
            'createdAt' => dt_to_iso($s['created_at']),
        ];
    }

    return [
        'session' => current_session(),
        'rankCatalog' => $rankCatalog,
        'members' => $members,
        'accounts' => $accounts,
        'channels' => $channels,
        'events' => $events,
        'announcements' => $announcements,
        'tournament' => $tournament,
        'tournamentApplications' => $tournamentApplications,
        'suggestions' => $suggestions,
    ];
}

function respond_ok(PDO $pdo, string $pinnedUsername): void
{
    echo json_encode(['ok' => true, 'state' => build_state($pdo, $pinnedUsername)], JSON_UNESCAPED_UNICODE);
    exit;
}

function respond_err(string $msg, int $code = 400): void
{
    http_response_code($code);
    echo json_encode(['ok' => false, 'error' => $msg], JSON_UNESCAPED_UNICODE);
    exit;
}

$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';

if ($method === 'GET' && ($_GET['action'] ?? '') === 'state') {
    respond_ok($pdo, $PINNED);
    exit;
}

if ($method !== 'POST') {
    respond_err('طريقة غير مدعومة', 405);
    exit;
}

$raw = file_get_contents('php://input');
$in = json_decode($raw ?: '{}', true);
if (!is_array($in)) {
    respond_err('جسم الطلب غير صالح');
    exit;
}

$action = (string)($in['action'] ?? '');
$sess = current_session();

try {
    switch ($action) {
        case 'login': {
            $user = strtolower(trim((string)($in['username'] ?? '')));
            $pass = (string)($in['password'] ?? '');
            if ($user === '' || $pass === '') {
                respond_err('أدخل اسم المستخدم وكلمة المرور.');
                break;
            }
            $st = $pdo->prepare('SELECT id, password_hash, member_id FROM accounts WHERE LOWER(username) = ? LIMIT 1');
            $st->execute([$user]);
            $row = $st->fetch();
            if (!$row || !password_verify($pass, $row['password_hash'])) {
                respond_err('اسم المستخدم أو كلمة المرور غير صحيحة.');
                break;
            }
            $_SESSION['account_id'] = $row['id'];
            $_SESSION['member_id'] = $row['member_id'];
            session_regenerate_id(true);
            respond_ok($pdo, $PINNED);
            break;
        }

        case 'logout': {
            $_SESSION = [];
            if (ini_get('session.use_cookies')) {
                $p = session_get_cookie_params();
                setcookie(session_name(), '', time() - 42000, $p['path'], $p['domain'], $p['secure'], $p['httponly']);
            }
            session_destroy();
            session_start();
            respond_ok($pdo, $PINNED);
            break;
        }

        case 'register': {
            $user = strtolower(trim((string)($in['username'] ?? '')));
            $pass = (string)($in['password'] ?? '');
            $pass2 = (string)($in['password2'] ?? '');
            $name = trim((string)($in['name'] ?? ''));
            if (strlen($user) < 3) {
                respond_err('اسم المستخدم يجب أن يكون 3 أحرف على الأقل.');
                break;
            }
            if (strlen($pass) < 6) {
                respond_err('كلمة المرور يجب أن تكون 6 أحرف على الأقل.');
                break;
            }
            if ($pass !== $pass2) {
                respond_err('تأكيد كلمة المرور غير مطابق.');
                break;
            }
            if ($name === '') {
                respond_err('أدخل الاسم الظاهر.');
                break;
            }
            $c = (int)$pdo->query('SELECT COUNT(*) FROM accounts')->fetchColumn();
            $st = $pdo->prepare('SELECT id FROM accounts WHERE LOWER(username) = ?');
            $st->execute([$user]);
            if ($st->fetch()) {
                respond_err('اسم المستخدم مستخدم مسبقاً.');
                break;
            }
            $memberId = uid();
            $accountId = uid();
            $pdo->prepare('INSERT INTO members (id, name) VALUES (?, ?)')->execute([$memberId, $name]);
            $ranks = $c === 0 ? ['مؤسس الفريق'] : [];
            foreach ($ranks as $rk) {
                $pdo->prepare('INSERT INTO member_ranks (member_id, rank_name) VALUES (?, ?)')->execute([$memberId, $rk]);
            }
            $hash = password_hash($pass, PASSWORD_DEFAULT);
            $pdo->prepare('INSERT INTO accounts (id, username, password_hash, member_id) VALUES (?,?,?,?)')
                ->execute([$accountId, $user, $hash, $memberId]);
            ensure_pinned_founder($pdo, $PINNED);
            $_SESSION['account_id'] = $accountId;
            $_SESSION['member_id'] = $memberId;
            session_regenerate_id(true);
            respond_ok($pdo, $PINNED);
            break;
        }

        case 'add_rank': {
            if (!$sess || !member_is_admin($pdo, $sess['memberId'])) {
                respond_err('غير مصرح.', 403);
                break;
            }
            $name = trim((string)($in['name'] ?? ''));
            if ($name === '') {
                respond_err('اسم الرتبة فارغ.');
                break;
            }
            $st = $pdo->prepare('SELECT id FROM rank_catalog WHERE name = ?');
            $st->execute([$name]);
            if ($st->fetch()) {
                respond_err('هذه الرتبة موجودة مسبقاً.');
                break;
            }
            $mx = (int)$pdo->query('SELECT COALESCE(MAX(sort_order),-1)+1 FROM rank_catalog')->fetchColumn();
            $pdo->prepare('INSERT INTO rank_catalog (name, sort_order) VALUES (?, ?)')->execute([$name, $mx]);
            respond_ok($pdo, $PINNED);
            break;
        }

        case 'remove_rank': {
            if (!$sess || !member_is_admin($pdo, $sess['memberId'])) {
                respond_err('غير مصرح.', 403);
                break;
            }
            $name = (string)($in['name'] ?? '');
            $pdo->prepare('DELETE FROM member_ranks WHERE rank_name = ?')->execute([$name]);
            $pdo->prepare('DELETE FROM rank_catalog WHERE name = ?')->execute([$name]);
            respond_ok($pdo, $PINNED);
            break;
        }

        case 'add_member': {
            if (!$sess || !member_is_admin($pdo, $sess['memberId'])) {
                respond_err('غير مصرح.', 403);
                break;
            }
            $name = trim((string)($in['name'] ?? ''));
            $ranks = $in['ranks'] ?? [];
            if (!is_array($ranks)) {
                $ranks = [];
            }
            $ranks = array_values(array_filter(array_map('strval', $ranks)));
            if ($name === '') {
                respond_err('اسم العضو فارغ.');
                break;
            }
            $rc = [];
            foreach ($pdo->query('SELECT name FROM rank_catalog') as $r) {
                $rc[] = $r['name'];
            }
            if (count($rc) > 0 && count($ranks) === 0) {
                respond_err('اختر رتبة واحدة على الأقل.');
                break;
            }
            $mid = uid();
            $pdo->prepare('INSERT INTO members (id, name) VALUES (?, ?)')->execute([$mid, $name]);
            foreach ($ranks as $rk) {
                $pdo->prepare('INSERT INTO member_ranks (member_id, rank_name) VALUES (?, ?)')->execute([$mid, $rk]);
            }
            respond_ok($pdo, $PINNED);
            break;
        }

        case 'delete_member': {
            if (!$sess || !member_is_admin($pdo, $sess['memberId'])) {
                respond_err('غير مصرح.', 403);
                break;
            }
            $id = (string)($in['memberId'] ?? '');
            if ($id === '') {
                respond_err('معرف العضو مفقود.');
                break;
            }
            $pdo->prepare('DELETE FROM accounts WHERE member_id = ?')->execute([$id]);
            $pdo->prepare('DELETE FROM members WHERE id = ?')->execute([$id]);
            if ($sess && ($sess['memberId'] ?? '') === $id) {
                $_SESSION = [];
                session_destroy();
                session_start();
            }
            respond_ok($pdo, $PINNED);
            break;
        }

        case 'update_member_ranks': {
            if (!$sess || !member_is_admin($pdo, $sess['memberId'])) {
                respond_err('غير مصرح.', 403);
                break;
            }
            $id = (string)($in['memberId'] ?? '');
            $ranks = $in['ranks'] ?? [];
            if (!is_array($ranks)) {
                $ranks = [];
            }
            $ranks = array_values(array_filter(array_map('strval', $ranks)));
            $pdo->prepare('DELETE FROM member_ranks WHERE member_id = ?')->execute([$id]);
            foreach ($ranks as $rk) {
                $pdo->prepare('INSERT INTO member_ranks (member_id, rank_name) VALUES (?, ?)')->execute([$id, $rk]);
            }
            ensure_pinned_founder($pdo, $PINNED);
            respond_ok($pdo, $PINNED);
            break;
        }

        case 'add_announcement': {
            if (!$sess || !member_is_admin($pdo, $sess['memberId'])) {
                respond_err('غير مصرح.', 403);
                break;
            }
            $title = trim((string)($in['title'] ?? ''));
            $body = trim((string)($in['body'] ?? ''));
            if ($title === '' || $body === '') {
                respond_err('عنوان ونص الإعلان مطلوبان.');
                break;
            }
            $id = uid();
            $now = (new DateTime())->format('Y-m-d H:i:s');
            $pdo->prepare('INSERT INTO announcements (id, title, body, created_at) VALUES (?,?,?,?)')
                ->execute([$id, $title, $body, $now]);
            respond_ok($pdo, $PINNED);
            break;
        }

        case 'delete_announcement': {
            if (!$sess || !member_is_admin($pdo, $sess['memberId'])) {
                respond_err('غير مصرح.', 403);
                break;
            }
            $id = (string)($in['id'] ?? '');
            $pdo->prepare('DELETE FROM announcements WHERE id = ?')->execute([$id]);
            respond_ok($pdo, $PINNED);
            break;
        }

        case 'add_channel': {
            if (!$sess || !member_is_admin($pdo, $sess['memberId'])) {
                respond_err('غير مصرح.', 403);
                break;
            }
            $name = trim((string)($in['name'] ?? ''));
            $url = trim((string)($in['url'] ?? ''));
            if ($name === '') {
                respond_err('اسم القناة مطلوب.');
                break;
            }
            if ($url !== '' && !preg_match('#^https?://#i', $url)) {
                $url = 'https://' . $url;
            }
            $pdo->prepare('INSERT INTO channels (id, name, url) VALUES (?,?,?)')->execute([uid(), $name, $url]);
            respond_ok($pdo, $PINNED);
            break;
        }

        case 'delete_channel': {
            if (!$sess || !member_is_admin($pdo, $sess['memberId'])) {
                respond_err('غير مصرح.', 403);
                break;
            }
            $id = (string)($in['id'] ?? '');
            $pdo->prepare('DELETE FROM channels WHERE id = ?')->execute([$id]);
            respond_ok($pdo, $PINNED);
            break;
        }

        case 'add_event': {
            if (!$sess || !member_is_admin($pdo, $sess['memberId'])) {
                respond_err('غير مصرح.', 403);
                break;
            }
            $title = trim((string)($in['title'] ?? ''));
            $when = (string)($in['when'] ?? '');
            $desc = trim((string)($in['desc'] ?? ''));
            if ($title === '' || $when === '') {
                respond_err('العنوان والتاريخ مطلوبان.');
                break;
            }
            $whenSql = iso_to_mysql($when);
            $pdo->prepare('INSERT INTO events (id, title, when_dt, description) VALUES (?,?,?,?)')
                ->execute([uid(), $title, $whenSql, $desc]);
            respond_ok($pdo, $PINNED);
            break;
        }

        case 'delete_event': {
            if (!$sess || !member_is_admin($pdo, $sess['memberId'])) {
                respond_err('غير مصرح.', 403);
                break;
            }
            $id = (string)($in['id'] ?? '');
            $pdo->prepare('DELETE FROM events WHERE id = ?')->execute([$id]);
            respond_ok($pdo, $PINNED);
            break;
        }

        case 'tournament_create': {
            if (!$sess || !member_is_admin($pdo, $sess['memberId'])) {
                respond_err('غير مصرح.', 403);
                break;
            }
            $c = (int)$pdo->query('SELECT COUNT(*) FROM tournaments')->fetchColumn();
            if ($c > 0) {
                respond_err('توجد بطولة مفتوحة بالفعل.');
                break;
            }
            $title = trim((string)($in['title'] ?? ''));
            $description = trim((string)($in['description'] ?? ''));
            if ($title === '') {
                respond_err('اسم البطولة مطلوب.');
                break;
            }
            $id = uid();
            $now = (new DateTime())->format('Y-m-d H:i:s');
            $pdo->prepare('INSERT INTO tournaments (id, title, description, created_at) VALUES (?,?,?,?)')
                ->execute([$id, $title, $description, $now]);
            respond_ok($pdo, $PINNED);
            break;
        }

        case 'tournament_close': {
            if (!$sess || !member_is_admin($pdo, $sess['memberId'])) {
                respond_err('غير مصرح.', 403);
                break;
            }
            $pdo->exec('DELETE FROM tournament_applications');
            $pdo->exec('DELETE FROM tournaments');
            respond_ok($pdo, $PINNED);
            break;
        }

        case 'tournament_apply': {
            if (!$sess) {
                respond_err('سجّل الدخول أولاً.', 401);
                break;
            }
            $tid = (string)($in['tournamentId'] ?? '');
            $st = $pdo->prepare('SELECT id FROM tournaments WHERE id = ?');
            $st->execute([$tid]);
            if (!$st->fetch()) {
                respond_err('لا توجد بطولة.');
                break;
            }
            $mid = $sess['memberId'];
            $mst = $pdo->prepare('SELECT name FROM members WHERE id = ?');
            $mst->execute([$mid]);
            $mname = $mst->fetchColumn();
            $pst = $pdo->prepare(
                'SELECT id FROM tournament_applications WHERE tournament_id = ? AND member_id = ? AND status = ?'
            );
            $pst->execute([$tid, $mid, 'pending']);
            if ($pst->fetch()) {
                respond_err('لديك طلب قيد المراجعة بالفعل.');
                break;
            }
            $now = (new DateTime())->format('Y-m-d H:i:s');
            $pdo->prepare(
                'INSERT INTO tournament_applications (id, tournament_id, member_id, member_name, status, created_at) VALUES (?,?,?,?,?,?)'
            )->execute([uid(), $tid, $mid, $mname, 'pending', $now]);
            respond_ok($pdo, $PINNED);
            break;
        }

        case 'tournament_approve':
        case 'tournament_reject': {
            if (!$sess || !member_is_admin($pdo, $sess['memberId'])) {
                respond_err('غير مصرح.', 403);
                break;
            }
            $appId = (string)($in['applicationId'] ?? '');
            $status = $action === 'tournament_approve' ? 'approved' : 'rejected';
            $now = (new DateTime())->format('Y-m-d H:i:s');
            $pdo->prepare(
                'UPDATE tournament_applications SET status = ?, decided_at = ? WHERE id = ? AND status = ?'
            )->execute([$status, $now, $appId, 'pending']);
            respond_ok($pdo, $PINNED);
            break;
        }

        case 'add_suggestion': {
            if (!$sess) {
                respond_err('سجّل الدخول أولاً.', 401);
                break;
            }
            $text = trim((string)($in['text'] ?? ''));
            if ($text === '') {
                respond_err('نص الاقتراح فارغ.');
                break;
            }
            $mid = $sess['memberId'];
            $mst = $pdo->prepare('SELECT name FROM members WHERE id = ?');
            $mst->execute([$mid]);
            $mname = $mst->fetchColumn() ?: '';
            $now = (new DateTime())->format('Y-m-d H:i:s');
            $pdo->prepare(
                'INSERT INTO suggestions (id, member_id, member_name, text, status, created_at) VALUES (?,?,?,?,?,?)'
            )->execute([uid(), $mid, $mname, $text, 'open', $now]);
            respond_ok($pdo, $PINNED);
            break;
        }

        case 'suggestion_done': {
            if (!$sess || !member_is_admin($pdo, $sess['memberId'])) {
                respond_err('غير مصرح.', 403);
                break;
            }
            $id = (string)($in['id'] ?? '');
            $pdo->prepare('UPDATE suggestions SET status = ? WHERE id = ?')->execute(['done', $id]);
            respond_ok($pdo, $PINNED);
            break;
        }

        case 'delete_suggestion': {
            if (!$sess || !member_is_admin($pdo, $sess['memberId'])) {
                respond_err('غير مصرح.', 403);
                break;
            }
            $id = (string)($in['id'] ?? '');
            $pdo->prepare('DELETE FROM suggestions WHERE id = ?')->execute([$id]);
            respond_ok($pdo, $PINNED);
            break;
        }

        case 'reset_all': {
            if (!$sess || !member_is_admin($pdo, $sess['memberId'])) {
                respond_err('غير مصرح.', 403);
                break;
            }
            $pdo->exec('SET FOREIGN_KEY_CHECKS=0');
            foreach (
                [
                    'tournament_applications',
                    'suggestions',
                    'announcements',
                    'events',
                    'channels',
                    'accounts',
                    'member_ranks',
                    'members',
                    'tournaments',
                    'rank_catalog',
                ] as $t
            ) {
                $pdo->exec("TRUNCATE TABLE `$t`");
            }
            $pdo->exec('SET FOREIGN_KEY_CHECKS=1');
            $pdo->prepare(
                'INSERT INTO rank_catalog (name, sort_order) VALUES (?,?),(?,?),(?,?),(?,?)'
            )->execute([
                'مؤسس الفريق',
                0,
                'نائب الفريق',
                1,
                'يوتيور',
                2,
                'ستريمر',
                3,
            ]);
            $_SESSION = [];
            session_destroy();
            session_start();
            respond_ok($pdo, $PINNED);
            break;
        }

        default:
            respond_err('إجراء غير معروف: ' . $action);
    }
} catch (Throwable $e) {
    http_response_code(500);
    echo json_encode(['ok' => false, 'error' => 'خطأ في الخادم.'], JSON_UNESCAPED_UNICODE);
}
