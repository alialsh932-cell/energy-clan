(function () {
  const STORAGE_KEY = "energy-clan-v1";
  const SESSION_KEY = "energy-session-user-id";
  const AUTH_ACCOUNT_KEY = "energy-auth-account-id";

  const DEFAULT_RANKS = ["مؤسس الفريق", "نائب الفريق", "يوتيور", "ستريمر"];

  const ADMIN_RANKS = new Set(["مؤسس الفريق", "نائب الفريق"]);

  const defaultState = () => ({
    rankCatalog: [...DEFAULT_RANKS],
    members: [],
    channels: [],
    events: [],
    accounts: [],
    announcements: [],
    tournament: null,
    tournamentApplications: [],
    suggestions: [],
  });

  function normalizeMember(m) {
    if (Array.isArray(m.ranks)) {
      return { ...m, ranks: m.ranks.filter(Boolean) };
    }
    if (m.rank) {
      return { ...m, ranks: [String(m.rank)] };
    }
    return { ...m, ranks: [] };
  }

  /** حساب مثبّت يبقى مؤسس فريق (اسم المستخدم كما يُخزَّن: أحرف صغيرة). */
  const PINNED_FOUNDER_USERNAME = "ali";

  function ensurePinnedFounderAccount(members, accounts) {
    const acc = accounts.find((a) => a.username === PINNED_FOUNDER_USERNAME);
    if (!acc) return false;
    const mem = members.find((m) => m.id === acc.memberId);
    if (!mem) return false;
    const next = ["مؤسس الفريق"];
    if (JSON.stringify(mem.ranks) !== JSON.stringify(next)) {
      mem.ranks = next;
      return true;
    }
    return false;
  }

  function load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return defaultState();
      const data = JSON.parse(raw);
      let rankCatalog = Array.isArray(data.rankCatalog) ? data.rankCatalog.filter(Boolean) : [];
      if (rankCatalog.length === 0) {
        rankCatalog = [...DEFAULT_RANKS];
      }
      const members = Array.isArray(data.members)
        ? data.members.map(normalizeMember)
        : [];
      const accounts = Array.isArray(data.accounts) ? data.accounts : [];
      const tournament =
        data.tournament && typeof data.tournament === "object" && data.tournament.id
          ? data.tournament
          : null;
      const state = {
        rankCatalog,
        members,
        channels: Array.isArray(data.channels) ? data.channels : [],
        events: Array.isArray(data.events) ? data.events : [],
        accounts,
        announcements: Array.isArray(data.announcements) ? data.announcements : [],
        tournament,
        tournamentApplications: Array.isArray(data.tournamentApplications)
          ? data.tournamentApplications
          : [],
        suggestions: Array.isArray(data.suggestions) ? data.suggestions : [],
      };
      if (ensurePinnedFounderAccount(state.members, state.accounts)) {
        try {
          localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
        } catch {
          /* ignore */
        }
      }
      return state;
    } catch {
      return defaultState();
    }
  }

  /** مسار API مطلق من عنوان الصفحة الحالي (يعمل حتى لو كان الموقع في مجلد فرعي). */
  function getApiBaseUrl() {
    const raw =
      typeof window.ENERGY_CLAN_API === "string" ? window.ENERGY_CLAN_API : "api/index.php";
    try {
      return new URL(raw, window.location.href).href;
    } catch {
      return raw;
    }
  }

  let useApi = false;
  /** سبب عدم الاتصال بالخادم (للتلميح فقط): file | ok | http_fail | not_json | bad_payload | network */
  let apiBootstrapReason = "unknown";

  function saveLocal() {
    if (useApi) return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      /* ignore */
    }
  }

  function applyServerState(s) {
    state.rankCatalog = Array.isArray(s.rankCatalog) ? s.rankCatalog : [];
    state.members = Array.isArray(s.members) ? s.members.map(normalizeMember) : [];
    state.accounts = Array.isArray(s.accounts)
      ? s.accounts.map((a) => ({
          id: a.id,
          username: a.username,
          memberId: a.memberId,
          passwordHash: "",
        }))
      : [];
    state.channels = Array.isArray(s.channels) ? s.channels : [];
    state.events = Array.isArray(s.events) ? s.events : [];
    state.announcements = Array.isArray(s.announcements) ? s.announcements : [];
    state.tournament =
      s.tournament && typeof s.tournament === "object" && s.tournament.id ? s.tournament : null;
    state.tournamentApplications = Array.isArray(s.tournamentApplications)
      ? s.tournamentApplications
      : [];
    state.suggestions = Array.isArray(s.suggestions) ? s.suggestions : [];
    if (s.session && s.session.accountId && s.session.memberId) {
      setAuthSession(s.session.accountId, s.session.memberId);
    } else {
      clearAuthSession();
    }
  }

  async function apiRequest(action, payload) {
    const r = await fetch(getApiBaseUrl(), {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, ...payload }),
    });
    const text = await r.text();
    const trimmed = text.trim();
    if (trimmed.startsWith("<") || (trimmed.length > 0 && !trimmed.startsWith("{"))) {
      throw new Error(
        "الخادم أعاد صفحة خطأ بدل JSON. تحقق من PHP وملف api/config.php واتصال MySQL."
      );
    }
    let j;
    try {
      j = JSON.parse(trimmed);
    } catch {
      throw new Error("استجابة غير صالحة من الخادم.");
    }
    if (!j || j.ok !== true) {
      throw new Error((j && j.error) || "فشل الطلب.");
    }
    if (j.state) applyServerState(j.state);
  }

  function updateStorageModeHint() {
    const el = $("#storage-mode-hint");
    if (!el) return;
    if (window.location.protocol === "file:") {
      el.textContent =
        "وضع محلي: الملف مفتوح من القرص — التسجيل يُحفظ في المتصفح فقط وليس في HeidiSQL.";
      el.className = "storage-mode-hint storage-mode-local";
      return;
    }
    if (useApi) {
      el.textContent =
        "متصل بقاعدة البيانات: الحسابات والبيانات تُحفظ في MySQL (جدول accounts في قاعدة energy_clan).";
      el.className = "storage-mode-hint storage-mode-api";
      return;
    }
    const detail =
      apiBootstrapReason === "not_json"
        ? " (الخادم لم يُرجع JSON — غالباً خطأ PHP أو مسار api/index.php خاطئ)"
        : apiBootstrapReason === "http_fail"
          ? " (طلب الحالة فشل — تحقق من تشغيل Apache/PHP)"
          : apiBootstrapReason === "network"
            ? " (تعذر الاتصال بالخادم)"
            : "";
    el.textContent =
      "وضع محلي: لم يتصل الموقع بـ API — التسجيل يُحفظ في المتصفح فقط وليست في HeidiSQL." + detail;
    el.className = "storage-mode-hint storage-mode-local";
  }

  async function bootstrapState() {
    if (window.location.protocol === "file:") {
      state = load();
      useApi = false;
      apiBootstrapReason = "file";
      return;
    }
    const base = getApiBaseUrl();
    const stateUrl = base + (base.includes("?") ? "&" : "?") + "action=state";
    try {
      const r = await fetch(stateUrl, { credentials: "same-origin", cache: "no-store" });
      const text = await r.text();
      if (!r.ok) {
        apiBootstrapReason = "http_fail";
        state = load();
        useApi = false;
        return;
      }
      const trimmed = text.trim();
      if (trimmed.startsWith("<") || !trimmed.startsWith("{")) {
        apiBootstrapReason = "not_json";
        state = load();
        useApi = false;
        return;
      }
      let j;
      try {
        j = JSON.parse(trimmed);
      } catch {
        apiBootstrapReason = "not_json";
        state = load();
        useApi = false;
        return;
      }
      if (j && j.ok === true && j.state) {
        useApi = true;
        apiBootstrapReason = "ok";
        applyServerState(j.state);
        return;
      }
      apiBootstrapReason = "bad_payload";
    } catch {
      apiBootstrapReason = "network";
    }
    state = load();
    useApi = false;
  }

  let state = defaultState();

  const $ = (sel) => document.querySelector(sel);

  function uid() {
    return crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2);
  }

  function normalizeUsername(u) {
    return String(u || "").trim().toLowerCase();
  }

  async function hashPassword(plain) {
    const data = new TextEncoder().encode(plain);
    if (globalThis.crypto?.subtle) {
      try {
        const buf = await crypto.subtle.digest("SHA-256", data);
        return Array.from(new Uint8Array(buf))
          .map((b) => b.toString(16).padStart(2, "0"))
          .join("");
      } catch {
        /* file:// أو سياق غير آمن */
      }
    }
    let h = 2166136261;
    for (let i = 0; i < plain.length; i++) {
      h ^= plain.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return "fnv1a-" + (h >>> 0).toString(16);
  }

  function getSessionUserId() {
    return sessionStorage.getItem(SESSION_KEY) || "";
  }

  function getSessionAccountId() {
    return sessionStorage.getItem(AUTH_ACCOUNT_KEY) || "";
  }

  function setAuthSession(accountId, memberId) {
    sessionStorage.setItem(AUTH_ACCOUNT_KEY, accountId);
    sessionStorage.setItem(SESSION_KEY, memberId);
  }

  function clearAuthSession() {
    sessionStorage.removeItem(AUTH_ACCOUNT_KEY);
    sessionStorage.removeItem(SESSION_KEY);
  }

  function getCurrentMember() {
    const id = getSessionUserId();
    if (!id) return null;
    return state.members.find((m) => m.id === id) || null;
  }

  function getCurrentAccount() {
    const id = getSessionAccountId();
    if (!id) return null;
    return state.accounts.find((a) => a.id === id) || null;
  }

  function isAuthenticated() {
    const accId = getSessionAccountId();
    const memId = getSessionUserId();
    if (!accId || !memId) return false;
    const acc = state.accounts.find((a) => a.id === accId);
    if (!acc || acc.memberId !== memId) return false;
    if (!state.members.some((m) => m.id === memId)) return false;
    return true;
  }

  function hasManagePermission(member) {
    if (!member || !Array.isArray(member.ranks)) return false;
    return member.ranks.some((r) => ADMIN_RANKS.has(r));
  }

  function allowRankAndMemberEdits() {
    if (!isAuthenticated()) return false;
    const m = getCurrentMember();
    return !!(m && hasManagePermission(m));
  }

  function allowChannelEventEdits() {
    if (!isAuthenticated()) return false;
    if (state.members.length === 0) return false;
    const m = getCurrentMember();
    return !!(m && hasManagePermission(m));
  }

  function allowReset() {
    if (!isAuthenticated()) return false;
    if (state.members.length === 0) return true;
    const m = getCurrentMember();
    return !!(m && hasManagePermission(m));
  }

  function removeAccountsForMember(memberId) {
    state.accounts = state.accounts.filter((a) => a.memberId !== memberId);
  }

  function updateShellVisibility() {
    const auth = $("#auth-overlay");
    const app = $("#app-shell");
    const authed = isAuthenticated();
    if (auth) auth.hidden = authed;
    if (app) app.hidden = !authed;
  }

  function renderAuthHints() {
    const hint = $("#auth-login-hint");
    if (!hint) return;
    if (state.accounts.length === 0) {
      hint.textContent = "لا يوجد حسابات بعد. أنشئ حساباً من تبويب «إنشاء حساب».";
    } else {
      hint.textContent = "";
    }
  }

  function setAuthTab(mode) {
    const loginForm = $("#form-auth-login");
    const regForm = $("#form-auth-register");
    document.querySelectorAll(".auth-tab").forEach((t) => {
      const active = t.getAttribute("data-auth-tab") === mode;
      t.classList.toggle("active", active);
      t.setAttribute("aria-selected", active ? "true" : "false");
    });
    if (loginForm) loginForm.classList.toggle("hidden", mode !== "login");
    if (regForm) regForm.classList.toggle("hidden", mode !== "register");
  }

  let editingMemberId = null;

  async function showLoadingThen(fn) {
    const loading = $("#loading-overlay");
    if (loading) loading.hidden = false;
    await new Promise((r) => setTimeout(r, 1950));
    if (loading) loading.hidden = true;
    if (typeof fn === "function") fn();
  }

  const ONBOARDING_DONE_PREFIX = "energy-onboarding-done-v1-";
  const ONBOARDING_STEP_COUNT = 4;
  let onboardingAccountId = null;
  let onboardingStep = 0;

  function syncOnboardingUI() {
    document.querySelectorAll(".onboarding-panel").forEach((el) => {
      const i = Number(el.getAttribute("data-onboarding-step"));
      const show = i === onboardingStep;
      el.hidden = !show;
      el.classList.toggle("active", show);
    });
    document.querySelectorAll(".onboarding-dot").forEach((btn) => {
      const i = Number(btn.getAttribute("data-onboarding-go"));
      const active = i === onboardingStep;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-selected", active ? "true" : "false");
    });
    const prev = $("#btn-onboarding-prev");
    const next = $("#btn-onboarding-next");
    const enter = $("#btn-onboarding-enter");
    if (prev) prev.disabled = onboardingStep === 0;
    if (next && enter) {
      const last = onboardingStep >= ONBOARDING_STEP_COUNT - 1;
      next.hidden = last;
      enter.hidden = !last;
    }
  }

  function openOnboarding(accountId) {
    onboardingAccountId = accountId;
    onboardingStep = 0;
    const ov = $("#onboarding-overlay");
    if (ov) ov.hidden = false;
    syncOnboardingUI();
  }

  function closeOnboarding() {
    onboardingAccountId = null;
    const ov = $("#onboarding-overlay");
    if (ov) ov.hidden = true;
  }

  function finishOnboarding() {
    if (onboardingAccountId) {
      try {
        localStorage.setItem(ONBOARDING_DONE_PREFIX + onboardingAccountId, "1");
      } catch {
        /* ignore */
      }
    }
    closeOnboarding();
  }

  function initOnboardingListeners() {
    const go = (step) => {
      onboardingStep = Math.max(0, Math.min(ONBOARDING_STEP_COUNT - 1, step));
      syncOnboardingUI();
    };

    $("#btn-onboarding-next")?.addEventListener("click", () => {
      go(onboardingStep + 1);
    });

    $("#btn-onboarding-prev")?.addEventListener("click", () => {
      go(onboardingStep - 1);
    });

    $("#btn-onboarding-enter")?.addEventListener("click", () => {
      finishOnboarding();
    });

    document.querySelectorAll(".onboarding-dot").forEach((btn) => {
      btn.addEventListener("click", () => {
        const i = Number(btn.getAttribute("data-onboarding-go"));
        if (!Number.isNaN(i)) go(i);
      });
    });
  }

  function formatDate(iso) {
    if (!iso) return "";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return new Intl.DateTimeFormat("ar", {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(d);
  }

  function escapeHtml(s) {
    const div = document.createElement("div");
    div.textContent = s;
    return div.innerHTML;
  }

  function escapeAttr(s) {
    return String(s).replace(/"/g, "&quot;");
  }

  function setFormLocked(formSel, locked) {
    const form = document.querySelector(formSel);
    if (!form) return;
    form.classList.toggle("form-locked", locked);
    form.querySelectorAll("input, select, textarea, button").forEach((el) => {
      el.disabled = locked;
    });
  }

  function applyFormLocks() {
    setFormLocked("#form-add-rank", !allowRankAndMemberEdits());
    setFormLocked("#form-member", !allowRankAndMemberEdits());
    setFormLocked("#form-announcement", !allowRankAndMemberEdits());
    setFormLocked("#form-channel", !allowChannelEventEdits());
    setFormLocked("#form-event", !allowChannelEventEdits());
    setFormLocked("#form-tournament-create", !allowRankAndMemberEdits());
    setFormLocked("#form-suggestion", !isAuthenticated());
    const btnCloseT = $("#btn-tournament-close");
    if (btnCloseT) btnCloseT.disabled = !allowRankAndMemberEdits() || !state.tournament;
    const btnReset = $("#btn-reset");
    if (btnReset) btnReset.disabled = !allowReset();
  }

  /** الرتب المتاحة + إضافة عضو: للمؤسس والنائب فقط. قائمة الأعضاء للجميع. */
  function updateMembersAdminVisibility() {
    const block = $("#members-admin-block");
    if (!block) return;
    block.hidden = !allowRankAndMemberEdits();
  }

  /** إضافة قناة + إضافة فعالية: للمؤسس والنائب فقط. القوائم للجميع. */
  function updateChannelsEventsAdminVisibility() {
    const ch = $("#channels-admin-block");
    const ev = $("#events-admin-block");
    const show = allowChannelEventEdits();
    if (ch) ch.hidden = !show;
    if (ev) ev.hidden = !show;
  }

  /** نموذج إضافة إعلان على الرئيسية: للمؤسس والنائب فقط. */
  function updateHomeAnnouncementsAdminVisibility() {
    const el = $("#home-announce-admin");
    if (!el) return;
    el.hidden = !allowRankAndMemberEdits();
  }

  /** إدارة البطولة وقائمة الطلبات: للمؤسس والنائب فقط عند الحاجة. */
  function updateTournamentVisibility() {
    const admin = $("#tournament-admin-block");
    const appsWrap = $("#tournament-apps-admin-wrap");
    const adminOk = allowRankAndMemberEdits();
    if (admin) admin.hidden = !adminOk;
    if (appsWrap) appsWrap.hidden = !adminOk || !state.tournament;
  }

  function renderAnnouncements() {
    const list = $("#list-announcements");
    const empty = $("#empty-announcements");
    if (!list || !empty) return;
    if (!Array.isArray(state.announcements)) state.announcements = [];
    const sorted = [...state.announcements].sort(
      (a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0)
    );
    const canEdit = allowRankAndMemberEdits();
    list.innerHTML = "";
    if (sorted.length === 0) {
      empty.classList.remove("hidden");
      return;
    }
    empty.classList.add("hidden");
    sorted.forEach((a) => {
      const li = document.createElement("li");
      li.className = "announcement-item";
      const when = a.createdAt ? formatDate(a.createdAt) : "";
      const del = canEdit
        ? `<button type="button" class="btn danger announcement-del" data-del-announcement="${escapeAttr(a.id)}">حذف</button>`
        : "";
      li.innerHTML = `
        <div class="announcement-card-inner">
          <span class="announcement-ribbon" aria-hidden="true"></span>
          <header class="announcement-head">
            <span class="announcement-kicker">إعلان رسمي</span>
            <h3 class="announcement-title">${escapeHtml(a.title || "")}</h3>
            ${when ? `<time class="announcement-date" datetime="${escapeAttr(a.createdAt)}">${escapeHtml(when)}</time>` : ""}
          </header>
          <div class="announcement-divider" aria-hidden="true"></div>
          <div class="announcement-body">${escapeHtml(a.body || "").replace(/\n/g, "<br />")}</div>
          ${del ? `<div class="announcement-footer">${del}</div>` : ""}
        </div>
      `;
      list.appendChild(li);
    });
    list.querySelectorAll("[data-del-announcement]").forEach((btn) => {
      btn.addEventListener("click", () => {
        void (async () => {
          if (!allowRankAndMemberEdits()) return;
          const id = btn.getAttribute("data-del-announcement");
          if (!id) return;
          if (useApi) {
            try {
              await apiRequest("delete_announcement", { id });
              renderAnnouncements();
            } catch (e) {
              alert(e.message || String(e));
            }
            return;
          }
          state.announcements = state.announcements.filter((x) => x.id !== id);
          saveLocal();
          renderAnnouncements();
        })();
      });
    });
  }

  function renderUserBar() {
    const bar = $("#user-bar");
    const msg = $("#session-msg");
    const text = $("#user-bar-text");
    if (!bar || !msg || !text) return;

    if (!isAuthenticated()) {
      text.textContent = "";
      msg.textContent = "";
      return;
    }

    const m = getCurrentMember();
    const acc = getCurrentAccount();
    if (!m) {
      clearAuthSession();
      updateShellVisibility();
      renderAuthHints();
      setAuthTab(state.accounts.length === 0 ? "register" : "login");
      fullRender();
      return;
    }

    const uname = acc ? acc.username : "";
    text.textContent = uname ? `${m.name} (@${uname})` : m.name;

    if (hasManagePermission(m)) {
      msg.textContent = "لديك صلاحية الإضافة والحذف (مؤسس أو نائب).";
    } else {
      msg.textContent = "عرض فقط؛ الإضافة والحذف للمؤسس والنائب فقط.";
    }
    applyFormLocks();
    updateMembersAdminVisibility();
    updateChannelsEventsAdminVisibility();
    updateHomeAnnouncementsAdminVisibility();
    updateTournamentVisibility();
  }

  function renderMemberRankCheckboxes() {
    const wrap = $("#member-ranks");
    if (!wrap) return;
    wrap.innerHTML = "";
    if (state.rankCatalog.length === 0) {
      wrap.innerHTML =
        '<p class="empty-hint" style="margin:0">لا توجد رتب في القائمة. أضف رتبة أعلاه أولاً.</p>';
      return;
    }
    state.rankCatalog.forEach((rank, i) => {
      const id = "member-rank-" + i;
      const label = document.createElement("label");
      label.className = "rank-check";
      label.innerHTML = `
        <input type="checkbox" name="memberRanks" value="${escapeAttr(rank)}" id="${escapeAttr(id)}" />
        <span>${escapeHtml(rank)}</span>
      `;
      wrap.appendChild(label);
    });
    applyFormLocks();
  }

  function renderRankCatalog() {
    const list = $("#rank-catalog-list");
    if (!list) return;
    list.innerHTML = "";
    const canEdit = allowRankAndMemberEdits();
    state.rankCatalog.forEach((rank) => {
      const li = document.createElement("li");
      const delBtn = canEdit
        ? `<button type="button" class="btn-remove-rank" data-remove-rank="${escapeAttr(rank)}" title="حذف الرتبة">×</button>`
        : "";
      li.innerHTML = `<span>${escapeHtml(rank)}</span>${delBtn}`;
      list.appendChild(li);
    });
    list.querySelectorAll("[data-remove-rank]").forEach((btn) => {
      btn.addEventListener("click", () => {
        void (async () => {
          if (!allowRankAndMemberEdits()) return;
          const rankName = btn.getAttribute("data-remove-rank");
          if (!rankName) return;
          if (!confirm(`حذف الرتبة «${rankName}» من القائمة ومن الأعضاء؟`)) return;
          if (useApi) {
            try {
              await apiRequest("remove_rank", { name: rankName });
              renderRankCatalog();
              renderMemberRankCheckboxes();
              renderMembers();
              renderUserBar();
            } catch (e) {
              alert(e.message || String(e));
            }
            return;
          }
          state.rankCatalog = state.rankCatalog.filter((r) => r !== rankName);
          state.members.forEach((mem) => {
            mem.ranks = mem.ranks.filter((r) => r !== rankName);
          });
          saveLocal();
          renderRankCatalog();
          renderMemberRankCheckboxes();
          renderMembers();
          renderUserBar();
        })();
      });
    });
  }

  function openEditRanksDialog(memberId) {
    if (!allowRankAndMemberEdits()) return;
    const dlg = $("#dialog-edit-ranks");
    const wrap = $("#edit-ranks-checkboxes");
    const titleEl = $("#edit-ranks-title");
    const subEl = $("#edit-ranks-sub");
    if (!dlg || !wrap || !titleEl || !subEl) return;
    const m = state.members.find((x) => x.id === memberId);
    if (!m) return;
    editingMemberId = memberId;
    titleEl.textContent = "تعيين رتب العضو";
    subEl.textContent = m.name;
    wrap.innerHTML = "";
    if (state.rankCatalog.length === 0) {
      wrap.innerHTML =
        '<p class="empty-hint" style="margin:0">لا توجد رتب في القائمة. أضف رتبة من «الرتب المتاحة» أولاً.</p>';
    } else {
      const ranks = Array.isArray(m.ranks) ? m.ranks : [];
      state.rankCatalog.forEach((rank, i) => {
        const id = "edit-rank-" + i + "-" + memberId.slice(0, 8);
        const checked = ranks.includes(rank) ? " checked" : "";
        const label = document.createElement("label");
        label.className = "rank-check";
        label.innerHTML = `
          <input type="checkbox" name="editRankPick" value="${escapeAttr(rank)}" id="${escapeAttr(id)}"${checked} />
          <span>${escapeHtml(rank)}</span>
        `;
        wrap.appendChild(label);
      });
    }
    if (typeof dlg.showModal === "function") dlg.showModal();
  }

  function closeEditRanksDialog() {
    editingMemberId = null;
    const dlg = $("#dialog-edit-ranks");
    if (dlg && typeof dlg.close === "function") dlg.close();
  }

  function renderMembers() {
    const list = $("#list-members");
    const empty = $("#empty-members");
    list.innerHTML = "";
    const canDel = allowRankAndMemberEdits();
    if (state.members.length === 0) {
      empty.classList.remove("hidden");
      empty.textContent = canDel
        ? "لا يوجد أعضاء بعد. يمكنك الإضافة من «إضافة عضو» أو انتظار تسجيل حسابات جديدة."
        : "لا يوجد أعضاء مسجّلين بعد.";
      return;
    }
    empty.classList.add("hidden");
    state.members.forEach((m) => {
      const li = document.createElement("li");
      const ranks = Array.isArray(m.ranks) ? m.ranks : [];
      const badges =
        ranks.length > 0
          ? `<div class="rank-badges">${ranks.map((r) => `<span class="rank-badge">${escapeHtml(r)}</span>`).join("")}</div>`
          : `<span class="sub pending-rank">بانتظار تعيين الرتبة من الإدارة</span>`;
      const actions = canDel
        ? `<div class="member-actions">
            <button type="button" class="btn secondary small" data-edit-ranks="${m.id}">تعيين الرتب</button>
            <button type="button" class="btn danger" data-del-member="${m.id}">حذف</button>
          </div>`
        : "";
      li.innerHTML = `
        <div class="meta">
          <span class="title">${escapeHtml(m.name)}</span>
          ${badges}
        </div>
        ${actions}
      `;
      list.appendChild(li);
    });
    list.querySelectorAll("[data-edit-ranks]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.getAttribute("data-edit-ranks");
        if (id) openEditRanksDialog(id);
      });
    });
    list.querySelectorAll("[data-del-member]").forEach((btn) => {
      btn.addEventListener("click", () => {
        void (async () => {
          if (!allowRankAndMemberEdits()) return;
          const id = btn.getAttribute("data-del-member");
          if (!id) return;
          if (useApi) {
            try {
              await apiRequest("delete_member", { memberId: id });
              updateShellVisibility();
              renderUserBar();
              renderMembers();
              renderRankCatalog();
              renderMemberRankCheckboxes();
              applyFormLocks();
            } catch (e) {
              alert(e.message || String(e));
            }
            return;
          }
          state.members = state.members.filter((x) => x.id !== id);
          removeAccountsForMember(id);
          if (getSessionUserId() === id) clearAuthSession();
          saveLocal();
          updateShellVisibility();
          renderUserBar();
          renderMembers();
          renderRankCatalog();
          renderMemberRankCheckboxes();
          applyFormLocks();
        })();
      });
    });
  }

  function renderChannels() {
    const list = $("#list-channels");
    const empty = $("#empty-channels");
    list.innerHTML = "";
    const canDel = allowChannelEventEdits();
    if (state.channels.length === 0) {
      empty.classList.remove("hidden");
      return;
    }
    empty.classList.add("hidden");
    state.channels.forEach((c) => {
      const li = document.createElement("li");
      const linkPart = c.url
        ? `<span class="sub"><a href="${escapeAttr(c.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(c.url)}</a></span>`
        : `<span class="sub">بدون رابط</span>`;
      const del = canDel
        ? `<button type="button" class="btn danger" data-del-channel="${c.id}">حذف</button>`
        : "";
      li.innerHTML = `
        <div class="meta">
          <span class="title">${escapeHtml(c.name)}</span>
          ${linkPart}
        </div>
        ${del}
      `;
      list.appendChild(li);
    });
    list.querySelectorAll("[data-del-channel]").forEach((btn) => {
      btn.addEventListener("click", () => {
        void (async () => {
          if (!allowChannelEventEdits()) return;
          const id = btn.getAttribute("data-del-channel");
          if (!id) return;
          if (useApi) {
            try {
              await apiRequest("delete_channel", { id });
              renderChannels();
            } catch (e) {
              alert(e.message || String(e));
            }
            return;
          }
          state.channels = state.channels.filter((x) => x.id !== id);
          saveLocal();
          renderChannels();
        })();
      });
    });
  }

  function renderEvents() {
    const list = $("#list-events");
    const empty = $("#empty-events");
    list.innerHTML = "";
    const sorted = [...state.events].sort((a, b) => new Date(b.when) - new Date(a.when));
    const canDel = allowChannelEventEdits();
    if (sorted.length === 0) {
      empty.classList.remove("hidden");
      return;
    }
    empty.classList.add("hidden");
    sorted.forEach((e) => {
      const li = document.createElement("li");
      const desc = e.desc ? `<p class="desc">${escapeHtml(e.desc)}</p>` : "";
      const del = canDel
        ? `<button type="button" class="btn danger" style="align-self:flex-start;margin-top:0.5rem" data-del-event="${e.id}">حذف</button>`
        : "";
      li.innerHTML = `
        <div class="event-head">
          <div class="meta">
            <span class="title">${escapeHtml(e.title)}</span>
          </div>
          <span class="when">${escapeHtml(formatDate(e.when))}</span>
        </div>
        ${desc}
        ${del}
      `;
      list.appendChild(li);
    });
    list.querySelectorAll("[data-del-event]").forEach((btn) => {
      btn.addEventListener("click", () => {
        void (async () => {
          if (!allowChannelEventEdits()) return;
          const id = btn.getAttribute("data-del-event");
          if (!id) return;
          if (useApi) {
            try {
              await apiRequest("delete_event", { id });
              renderEvents();
            } catch (e) {
              alert(e.message || String(e));
            }
            return;
          }
          state.events = state.events.filter((x) => x.id !== id);
          saveLocal();
          renderEvents();
        })();
      });
    });
  }

  function getTournamentAppsForCurrent() {
    if (!state.tournament) return [];
    const tid = state.tournament.id;
    return (state.tournamentApplications || []).filter((a) => a.tournamentId === tid);
  }

  async function submitTournamentApplication() {
    if (!isAuthenticated() || !state.tournament) return;
    const m = getCurrentMember();
    if (!m) return;
    const apps = getTournamentAppsForCurrent();
    const pending = apps.some((a) => a.memberId === m.id && a.status === "pending");
    if (pending) {
      alert("لديك طلب قيد المراجعة بالفعل.");
      return;
    }
    if (useApi) {
      try {
        await apiRequest("tournament_apply", { tournamentId: state.tournament.id });
        renderTournament();
      } catch (e) {
        alert(e.message || String(e));
      }
      return;
    }
    if (!Array.isArray(state.tournamentApplications)) state.tournamentApplications = [];
    state.tournamentApplications.push({
      id: uid(),
      tournamentId: state.tournament.id,
      memberId: m.id,
      memberName: m.name,
      status: "pending",
      createdAt: new Date().toISOString(),
    });
    saveLocal();
    renderTournament();
  }

  function renderTournament() {
    if (!Array.isArray(state.tournamentApplications)) state.tournamentApplications = [];
    const wrapCreate = $("#wrap-tournament-create");
    const wrapActive = $("#wrap-tournament-active-admin");
    const titleEl = $("#tournament-admin-title");
    const descEl = $("#tournament-admin-desc");
    const publicRoot = $("#tournament-public-root");
    const list = $("#list-tournament-apps");
    const emptyApps = $("#empty-tournament-apps");

    if (wrapCreate && wrapActive) {
      const has = !!state.tournament;
      wrapCreate.hidden = has;
      wrapActive.hidden = !has;
      if (has && titleEl && descEl && state.tournament) {
        titleEl.textContent = state.tournament.title || "";
        const d = state.tournament.description || "";
        descEl.textContent = d;
        descEl.style.display = d.trim() ? "block" : "none";
      }
    }

    if (publicRoot) {
      if (!state.tournament) {
        publicRoot.innerHTML =
          '<p class="empty-hint" style="margin:0">لا توجد بطولة مفتوحة للتسجيل حالياً.</p>';
      } else {
        const t = state.tournament;
        const descHtml = (t.description || "").trim()
          ? `<div class="tournament-body">${escapeHtml(t.description).replace(/\n/g, "<br />")}</div>`
          : "";
        let memberBlock = "";
        if (!isAuthenticated()) {
          memberBlock =
            '<p class="card-hint" style="margin-top:0.75rem">سجّل الدخول لتتمكن من تقديم طلب انضمام للبطولة.</p>';
        } else {
          const m = getCurrentMember();
          if (!m) {
            memberBlock = '<p class="card-hint" style="margin-top:0.75rem">تعذر تحميل بيانات العضو.</p>';
          } else {
            const apps = getTournamentAppsForCurrent();
            const mine = apps.filter((a) => a.memberId === m.id);
            const pending = mine.find((a) => a.status === "pending");
            const approved = mine.find((a) => a.status === "approved");
            const rejected = mine.filter((a) => a.status === "rejected").sort(
              (a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0)
            )[0];
            if (approved) {
              memberBlock =
                '<p class="tournament-status-msg tournament-status-ok">تم قبول طلبك في هذه البطولة.</p>';
            } else if (pending) {
              memberBlock =
                '<p class="tournament-status-msg">طلبك قيد مراجعة الإدارة.</p>';
            } else if (rejected) {
              memberBlock =
                '<p class="tournament-status-msg tournament-status-bad">تم رفض طلبك في هذه البطولة.</p>' +
                '<button type="button" class="btn secondary" id="btn-tournament-reapply">تقديم طلب جديد</button>';
            } else {
              memberBlock =
                '<button type="button" class="btn primary" id="btn-tournament-apply">تقديم طلب انضمام</button>';
            }
          }
        }
        publicRoot.innerHTML = `
          <div class="tournament-head-block">
            <h3 class="tournament-public-title">${escapeHtml(t.title || "")}</h3>
            ${descHtml}
          </div>
          ${memberBlock}
        `;
      }
    }

    if (list && emptyApps) {
      list.innerHTML = "";
      const canManage = allowRankAndMemberEdits() && state.tournament;
      if (!canManage || !state.tournament) {
        emptyApps.classList.add("hidden");
      } else {
        const apps = getTournamentAppsForCurrent();
        const sorted = [...apps].sort((a, b) => {
          const pa = a.status === "pending" ? 0 : 1;
          const pb = b.status === "pending" ? 0 : 1;
          if (pa !== pb) return pa - pb;
          return new Date(b.createdAt || 0) - new Date(a.createdAt || 0);
        });
        if (sorted.length === 0) {
          emptyApps.classList.remove("hidden");
        } else {
          emptyApps.classList.add("hidden");
          const statusLabel = (s) =>
            s === "pending"
              ? "قيد المراجعة"
              : s === "approved"
                ? "مقبول"
                : "مرفوض";
          sorted.forEach((a) => {
            const li = document.createElement("li");
            const when = a.createdAt ? formatDate(a.createdAt) : "";
            const actions =
              a.status === "pending"
                ? `<div class="tournament-app-actions">
                    <button type="button" class="btn secondary small" data-tournament-approve="${escapeAttr(a.id)}">قبول</button>
                    <button type="button" class="btn danger small" data-tournament-reject="${escapeAttr(a.id)}">رفض</button>
                  </div>`
                : "";
            li.innerHTML = `
              <div class="meta">
                <span class="title">${escapeHtml(a.memberName || "")}</span>
                <span class="sub">${when ? escapeHtml(when) : ""}</span>
                <span class="tournament-app-status status-${a.status === "pending" ? "pending" : a.status === "approved" ? "approved" : "rejected"}">${escapeHtml(statusLabel(a.status))}</span>
              </div>
              ${actions}
            `;
            list.appendChild(li);
          });
        }
      }
    }
    updateTournamentVisibility();
  }

  function renderSuggestions() {
    if (!Array.isArray(state.suggestions)) state.suggestions = [];
    const list = $("#list-suggestions");
    const empty = $("#empty-suggestions");
    if (!list || !empty) return;
    const sorted = [...state.suggestions].sort(
      (a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0)
    );
    const canManage = allowRankAndMemberEdits();
    list.innerHTML = "";
    if (sorted.length === 0) {
      empty.classList.remove("hidden");
      return;
    }
    empty.classList.add("hidden");
    sorted.forEach((s) => {
      const li = document.createElement("li");
      const when = s.createdAt ? formatDate(s.createdAt) : "";
      const done = s.status === "done";
      const statusBadge = done
        ? '<span class="suggestion-status done">تمت المراجعة</span>'
        : '<span class="suggestion-status open">مفتوح</span>';
      const adminBtns = canManage
        ? `<div class="suggestion-admin-actions">
            ${!done ? `<button type="button" class="btn secondary small" data-suggestion-done="${escapeAttr(s.id)}">تمت المراجعة</button>` : ""}
            <button type="button" class="btn danger small" data-suggestion-del="${escapeAttr(s.id)}">حذف</button>
          </div>`
        : "";
      li.innerHTML = `
        <div class="suggestion-item-inner">
          <div class="meta">
            <span class="title">${escapeHtml(s.memberName || "")}</span>
            <span class="sub">${when ? escapeHtml(when) : ""} ${statusBadge}</span>
          </div>
          <p class="suggestion-text">${escapeHtml(s.text || "").replace(/\n/g, "<br />")}</p>
          ${adminBtns}
        </div>
      `;
      list.appendChild(li);
    });
  }

  function fullRender() {
    renderAuthHints();
    renderUserBar();
    renderRankCatalog();
    renderMemberRankCheckboxes();
    renderMembers();
    renderChannels();
    renderEvents();
    renderAnnouncements();
    renderTournament();
    renderSuggestions();
    applyFormLocks();
    updateMembersAdminVisibility();
    updateChannelsEventsAdminVisibility();
    updateHomeAnnouncementsAdminVisibility();
    updateTournamentVisibility();
    updateStorageModeHint();
  }

  function activateMainPanel(panelId) {
    if (!panelId) return;
    document.querySelectorAll(".nav-tabs .tab").forEach((t) => {
      const active = t.getAttribute("data-panel") === panelId;
      t.classList.toggle("active", active);
      t.setAttribute("aria-selected", active ? "true" : "false");
    });
    document.querySelectorAll(".panel").forEach((p) => {
      const isActive = p.id === "panel-" + panelId;
      p.classList.toggle("active", isActive);
      p.hidden = !isActive;
    });
  }

  document.querySelectorAll(".nav-tabs .tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      activateMainPanel(tab.getAttribute("data-panel"));
    });
  });

  document.querySelectorAll(".home-jump").forEach((btn) => {
    btn.addEventListener("click", () => {
      activateMainPanel(btn.getAttribute("data-jump-panel"));
    });
  });

  document.querySelectorAll(".auth-tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      const mode = tab.getAttribute("data-auth-tab");
      if (mode === "login" || mode === "register") setAuthTab(mode);
    });
  });

  $("#form-auth-login").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const fd = new FormData(ev.target);
    const user = normalizeUsername(fd.get("loginUser"));
    const pass = String(fd.get("loginPass") || "");
    if (!user || !pass) return;
    if (useApi) {
      try {
        await apiRequest("login", { username: user, password: pass });
        await showLoadingThen(() => {
          updateShellVisibility();
          fullRender();
        });
      } catch (e) {
        alert(e.message || String(e));
      }
      return;
    }
    const acc = state.accounts.find((a) => a.username === user);
    if (!acc) {
      alert("اسم المستخدم أو كلمة المرور غير صحيحة.");
      return;
    }
    const h = await hashPassword(pass);
    if (h !== acc.passwordHash) {
      alert("اسم المستخدم أو كلمة المرور غير صحيحة.");
      return;
    }
    setAuthSession(acc.id, acc.memberId);
    await showLoadingThen(() => {
      updateShellVisibility();
      fullRender();
    });
  });

  $("#form-auth-register").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const fd = new FormData(ev.target);
    const user = normalizeUsername(fd.get("regUser"));
    const pass = String(fd.get("regPass") || "");
    const pass2 = String(fd.get("regPass2") || "");
    const name = String(fd.get("regName") || "").trim();
    if (!user || user.length < 3) {
      alert("اسم المستخدم يجب أن يكون 3 أحرف على الأقل.");
      return;
    }
    if (pass.length < 6) {
      alert("كلمة المرور يجب أن تكون 6 أحرف على الأقل.");
      return;
    }
    if (pass !== pass2) {
      alert("تأكيد كلمة المرور غير مطابق.");
      return;
    }
    if (!name) return;
    if (useApi) {
      try {
        await apiRequest("register", { username: user, password: pass, password2: pass2, name });
        const acc = state.accounts.find((a) => a.username === user);
        const accountId = acc ? acc.id : "";
        ev.target.reset();
        await showLoadingThen(() => {
          updateShellVisibility();
          fullRender();
          setAuthTab("login");
          if (accountId) openOnboarding(accountId);
        });
      } catch (e) {
        alert(e.message || String(e));
      }
      return;
    }
    if (state.accounts.some((a) => a.username === user)) {
      alert("اسم المستخدم مستخدم مسبقاً.");
      return;
    }
    const isFirstAccountEver = state.accounts.length === 0;
    const ranks = isFirstAccountEver ? ["مؤسس الفريق"] : [];
    const memberId = uid();
    const accountId = uid();
    const passwordHash = await hashPassword(pass);
    state.members.push({ id: memberId, name, ranks });
    state.accounts.push({
      id: accountId,
      username: user,
      passwordHash,
      memberId,
    });
    saveLocal();
    setAuthSession(accountId, memberId);
    ev.target.reset();
    await showLoadingThen(() => {
      updateShellVisibility();
      fullRender();
      setAuthTab("login");
      openOnboarding(accountId);
    });
  });

  $("#btn-logout").addEventListener("click", () => {
    void (async () => {
      if (useApi) {
        try {
          await apiRequest("logout");
        } catch (e) {
          alert(e.message || String(e));
        }
      } else {
        clearAuthSession();
      }
      updateShellVisibility();
      renderAuthHints();
      setAuthTab(state.accounts.length === 0 ? "register" : "login");
      fullRender();
    })();
  });

  $("#form-add-rank").addEventListener("submit", (ev) => {
    ev.preventDefault();
    if (!allowRankAndMemberEdits()) return;
    const fd = new FormData(ev.target);
    const name = String(fd.get("newRank") || "").trim();
    if (!name) return;
    if (!useApi && state.rankCatalog.includes(name)) {
      alert("هذه الرتبة موجودة مسبقاً.");
      return;
    }
    void (async () => {
      if (useApi) {
        try {
          await apiRequest("add_rank", { name });
          ev.target.reset();
          renderRankCatalog();
          renderMemberRankCheckboxes();
        } catch (e) {
          alert(e.message || String(e));
        }
        return;
      }
      state.rankCatalog.push(name);
      saveLocal();
      ev.target.reset();
      renderRankCatalog();
      renderMemberRankCheckboxes();
    })();
  });

  $("#form-member").addEventListener("submit", (ev) => {
    ev.preventDefault();
    if (!allowRankAndMemberEdits()) return;
    const fd = new FormData(ev.target);
    const name = String(fd.get("memberName") || "").trim();
    if (!name) return;
    const checked = ev.target.querySelectorAll('input[name="memberRanks"]:checked');
    const ranks = Array.from(checked).map((el) => String(el.value));
    if (state.rankCatalog.length > 0 && ranks.length === 0) {
      alert("اختر رتبة واحدة على الأقل (أو أضف رتباً للقائمة أولاً).");
      return;
    }
    void (async () => {
      if (useApi) {
        try {
          await apiRequest("add_member", { name, ranks });
          ev.target.reset();
          renderMemberRankCheckboxes();
          renderMembers();
          renderUserBar();
        } catch (e) {
          alert(e.message || String(e));
        }
        return;
      }
      state.members.push({ id: uid(), name, ranks });
      saveLocal();
      ev.target.reset();
      renderMemberRankCheckboxes();
      renderMembers();
      renderUserBar();
    })();
  });

  $("#form-announcement").addEventListener("submit", (ev) => {
    ev.preventDefault();
    if (!allowRankAndMemberEdits()) return;
    const fd = new FormData(ev.target);
    const title = String(fd.get("annTitle") || "").trim();
    const body = String(fd.get("annBody") || "").trim();
    if (!title || !body) return;
    void (async () => {
      if (useApi) {
        try {
          await apiRequest("add_announcement", { title, body });
          ev.target.reset();
          renderAnnouncements();
        } catch (e) {
          alert(e.message || String(e));
        }
        return;
      }
      if (!Array.isArray(state.announcements)) state.announcements = [];
      state.announcements.push({
        id: uid(),
        title,
        body,
        createdAt: new Date().toISOString(),
      });
      saveLocal();
      ev.target.reset();
      renderAnnouncements();
    })();
  });

  $("#form-channel").addEventListener("submit", (ev) => {
    ev.preventDefault();
    if (!allowChannelEventEdits()) return;
    const fd = new FormData(ev.target);
    const name = String(fd.get("channelName") || "").trim();
    let url = String(fd.get("channelUrl") || "").trim();
    if (!name) return;
    if (url && !/^https?:\/\//i.test(url)) url = "https://" + url;
    void (async () => {
      if (useApi) {
        try {
          await apiRequest("add_channel", { name, url: url || "" });
          ev.target.reset();
          renderChannels();
        } catch (e) {
          alert(e.message || String(e));
        }
        return;
      }
      state.channels.push({ id: uid(), name, url: url || "" });
      saveLocal();
      ev.target.reset();
      renderChannels();
    })();
  });

  $("#form-event").addEventListener("submit", (ev) => {
    ev.preventDefault();
    if (!allowChannelEventEdits()) return;
    const fd = new FormData(ev.target);
    const title = String(fd.get("eventTitle") || "").trim();
    const when = String(fd.get("eventWhen") || "");
    const desc = String(fd.get("eventDesc") || "").trim();
    if (!title || !when) return;
    const whenIso = new Date(when).toISOString();
    void (async () => {
      if (useApi) {
        try {
          await apiRequest("add_event", { title, when: whenIso, desc });
          ev.target.reset();
          renderEvents();
        } catch (e) {
          alert(e.message || String(e));
        }
        return;
      }
      state.events.push({ id: uid(), title, when: whenIso, desc });
      saveLocal();
      ev.target.reset();
      renderEvents();
    })();
  });

  $("#btn-save-edit-ranks").addEventListener("click", () => {
    if (!editingMemberId || !allowRankAndMemberEdits()) return;
    const wrap = $("#edit-ranks-checkboxes");
    if (!wrap) return;
    const checked = wrap.querySelectorAll('input[name="editRankPick"]:checked');
    const ranks = Array.from(checked).map((el) => String(el.value));
    const mid = editingMemberId;
    void (async () => {
      if (useApi) {
        try {
          await apiRequest("update_member_ranks", { memberId: mid, ranks });
          closeEditRanksDialog();
          renderMembers();
          renderUserBar();
        } catch (e) {
          alert(e.message || String(e));
        }
        return;
      }
      const mem = state.members.find((x) => x.id === mid);
      if (mem) {
        mem.ranks = ranks;
        saveLocal();
      }
      closeEditRanksDialog();
      renderMembers();
      renderUserBar();
    })();
  });

  $("#btn-cancel-edit-ranks").addEventListener("click", () => {
    closeEditRanksDialog();
  });

  $("#dialog-edit-ranks").addEventListener("cancel", () => {
    closeEditRanksDialog();
  });

  $("#form-tournament-create").addEventListener("submit", (ev) => {
    ev.preventDefault();
    if (!allowRankAndMemberEdits()) return;
    if (state.tournament) {
      alert("توجد بطولة مفتوحة بالفعل. أنهِها قبل فتح بطولة جديدة.");
      return;
    }
    const fd = new FormData(ev.target);
    const title = String(fd.get("tournamentTitle") || "").trim();
    const description = String(fd.get("tournamentDesc") || "").trim();
    if (!title) return;
    void (async () => {
      if (useApi) {
        try {
          await apiRequest("tournament_create", { title, description });
          ev.target.reset();
          renderTournament();
        } catch (e) {
          alert(e.message || String(e));
        }
        return;
      }
      state.tournament = {
        id: uid(),
        title,
        description,
        createdAt: new Date().toISOString(),
      };
      saveLocal();
      ev.target.reset();
      renderTournament();
    })();
  });

  $("#btn-tournament-close").addEventListener("click", () => {
    if (!allowRankAndMemberEdits() || !state.tournament) return;
    if (!confirm("إنهاء البطولة وحذف جميع طلبات الانضمام المرتبطة بها؟")) return;
    void (async () => {
      if (useApi) {
        try {
          await apiRequest("tournament_close");
          renderTournament();
        } catch (e) {
          alert(e.message || String(e));
        }
        return;
      }
      const tid = state.tournament.id;
      state.tournament = null;
      state.tournamentApplications = (state.tournamentApplications || []).filter(
        (a) => a.tournamentId !== tid
      );
      saveLocal();
      renderTournament();
    })();
  });

  $("#form-suggestion").addEventListener("submit", (ev) => {
    ev.preventDefault();
    if (!isAuthenticated()) {
      alert("سجّل الدخول لإرسال اقتراح.");
      return;
    }
    const m = getCurrentMember();
    if (!m) return;
    const fd = new FormData(ev.target);
    const text = String(fd.get("suggestionText") || "").trim();
    if (!text) return;
    void (async () => {
      if (useApi) {
        try {
          await apiRequest("add_suggestion", { text });
          ev.target.reset();
          renderSuggestions();
        } catch (e) {
          alert(e.message || String(e));
        }
        return;
      }
      if (!Array.isArray(state.suggestions)) state.suggestions = [];
      state.suggestions.push({
        id: uid(),
        memberId: m.id,
        memberName: m.name,
        text,
        status: "open",
        createdAt: new Date().toISOString(),
      });
      saveLocal();
      ev.target.reset();
      renderSuggestions();
    })();
  });

  const panelTournament = $("#panel-tournament");
  if (panelTournament) {
    panelTournament.addEventListener("click", (e) => {
      const t = e.target;
      if (t && (t.id === "btn-tournament-apply" || t.id === "btn-tournament-reapply")) {
        submitTournamentApplication();
        return;
      }
      const appr = t.closest && t.closest("[data-tournament-approve]");
      if (appr && allowRankAndMemberEdits()) {
        const id = appr.getAttribute("data-tournament-approve");
        void (async () => {
          if (useApi) {
            try {
              await apiRequest("tournament_approve", { applicationId: id });
              renderTournament();
            } catch (e) {
              alert(e.message || String(e));
            }
            return;
          }
          const app = state.tournamentApplications.find((x) => x.id === id);
          if (app && app.status === "pending") {
            app.status = "approved";
            app.decidedAt = new Date().toISOString();
            saveLocal();
            renderTournament();
          }
        })();
        return;
      }
      const rej = t.closest && t.closest("[data-tournament-reject]");
      if (rej && allowRankAndMemberEdits()) {
        const id = rej.getAttribute("data-tournament-reject");
        void (async () => {
          if (useApi) {
            try {
              await apiRequest("tournament_reject", { applicationId: id });
              renderTournament();
            } catch (e) {
              alert(e.message || String(e));
            }
            return;
          }
          const app = state.tournamentApplications.find((x) => x.id === id);
          if (app && app.status === "pending") {
            app.status = "rejected";
            app.decidedAt = new Date().toISOString();
            saveLocal();
            renderTournament();
          }
        })();
      }
    });
  }

  const panelSuggestions = $("#panel-suggestions");
  if (panelSuggestions) {
    panelSuggestions.addEventListener("click", (e) => {
      const t = e.target;
      const doneBtn = t.closest && t.closest("[data-suggestion-done]");
      if (doneBtn && allowRankAndMemberEdits()) {
        const id = doneBtn.getAttribute("data-suggestion-done");
        void (async () => {
          if (useApi) {
            try {
              await apiRequest("suggestion_done", { id });
              renderSuggestions();
            } catch (e) {
              alert(e.message || String(e));
            }
            return;
          }
          const s = state.suggestions.find((x) => x.id === id);
          if (s) {
            s.status = "done";
            saveLocal();
            renderSuggestions();
          }
        })();
        return;
      }
      const delBtn = t.closest && t.closest("[data-suggestion-del]");
      if (delBtn && allowRankAndMemberEdits()) {
        const id = delBtn.getAttribute("data-suggestion-del");
        if (id && confirm("حذف هذا الاقتراح؟")) {
          void (async () => {
            if (useApi) {
              try {
                await apiRequest("delete_suggestion", { id });
                renderSuggestions();
              } catch (e) {
                alert(e.message || String(e));
              }
              return;
            }
            state.suggestions = state.suggestions.filter((x) => x.id !== id);
            saveLocal();
            renderSuggestions();
          })();
        }
      }
    });
  }

  $("#btn-reset").addEventListener("click", () => {
    if (!allowReset()) return;
    if (
      !confirm(
        "سيتم حذف كل البيانات (الحسابات، الأعضاء، القنوات، الفعاليات، البطولة، الاقتراحات، الإعلانات). متابعة؟"
      )
    ) {
      return;
    }
    void (async () => {
      if (useApi) {
        try {
          await apiRequest("reset_all");
          updateShellVisibility();
          renderAuthHints();
          setAuthTab("register");
          fullRender();
        } catch (e) {
          alert(e.message || String(e));
        }
        return;
      }
      state = defaultState();
      saveLocal();
      clearAuthSession();
      updateShellVisibility();
      renderAuthHints();
      setAuthTab("register");
      fullRender();
    })();
  });

  initOnboardingListeners();

  void (async function boot() {
    await bootstrapState();
    if (!isAuthenticated()) {
      setAuthTab(state.accounts.length === 0 ? "register" : "login");
    } else {
      updateShellVisibility();
    }
    renderAuthHints();
    fullRender();
  })();
})();
