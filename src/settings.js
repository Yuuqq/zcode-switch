import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { esc, toast, openPwModal, installDelegation, dismissSplash } from "./ui.js";
import { ic } from "./icons.js";
import { init, t, lang, stripErr } from "./i18n.js";
import { connectivityHtml, magpieHtml, releaseUrl, installSteps } from "./settings-diagnostics.js";
import { IS_MAC, initGlass } from "./glass.js";

const $app = document.getElementById("app");
let state = null;
let autostart = false;
let busy = false;
let appVer = "";
let proxyDraft = null;
let proxyTesting = false;
let proxyReport = null;
let proxyError = false;
let magpieBusy = false;
let magpieError = false;
let magpieDiagnostics = null;

async function refresh() {
  state = await invoke("get_state");
  autostart = await invoke("autostart_status").catch(() => false);
  if (state?.language) init(state.language);
}

async function guard(fn) {
  if (busy) return;
  busy = true;
  try {
    await fn();
  } catch (e) {
    toast(stripErr(e), "err");
  } finally {
    busy = false;
  }
}

const actions = {
  async testProxy() {
    if (proxyTesting) return;
    const proxy = document.querySelector(".settings input.auth-proxy")?.value.trim() || null;
    proxyTesting = true; proxyError = false; proxyReport = null; render();
    try { proxyReport = await invoke("test_proxy_connection", { proxy }); }
    catch { proxyError = true; }
    finally { proxyTesting = false; render(); }
  },

  async magpieDiagnostics() {
    if (magpieBusy) return;
    magpieBusy = true; magpieError = false; render();
    try { magpieDiagnostics = await invoke("get_magpie_diagnostics"); }
    catch { magpieError = true; }
    finally { magpieBusy = false; render(); }
  },

  async openMagpieRelease() {
    try { await invoke("open_external", { url: releaseUrl(appVer) }); }
    catch { toast(t("diag.openError"), "err"); }
  },

  async copyMagpieSteps() {
    const field = document.querySelector(".magpie-install");
    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(installSteps(appVer));
      else {
        field.focus(); field.select();
        if (!document.execCommand?.("copy")) throw new Error("clipboard unavailable");
      }
      toast(t("diag.copied"), "ok");
    } catch { field?.focus(); field?.select(); toast(t("diag.copyError"), "warn"); }
  },

  async setLoginMethod(method) {
    await guard(async () => {
      await invoke("set_login_method", { method });
      await refresh(); render();
    });
  },
  async refresh() { await refresh(); render(); },

  async openGitHub() {
    await invoke("open_external", { url: "https://github.com/pjpv/zcode-switch" });
  },

  async setLang(l) {
    if (l === lang()) return;
    await guard(async () => {
      await invoke("set_language", { lang: l });
      await refresh(); render();
    });
  },

  async toggleAutostart() {
    await guard(async () => {
      const v = await invoke("autostart_set", { enable: !autostart });
      autostart = v;
      toast(v ? t("s.autostartOnToast") : t("s.autostartOffToast"));
      render();
    });
  },

  async toggleBehavior(key) {
    await guard(async () => {
      await invoke("set_behavior", {
        launchAfterSwitch: key === "launch" ? !state.launch_after_switch : null,
        closeToTray: key === "tray" ? !state.close_to_tray : null,
        hotSwitch: key === "hot" ? !state.hot_switch : null,
        activityProbe: key === "probe" ? !state.activity_probe : null,
        claimAtEffective: key === "atm" ? !state.claim_at_effective : null,
      });
      await refresh(); render();
      toast(t("s.savedToast"));
    });
  },

  /// 导出脱敏诊断日志：对方把 JSON 发过来即可排查「为什么他刷不出活动」
  async exportDiag() {
    await guard(async () => {
      const r = await invoke("export_diagnostics", {});
      if (!r?.picked) return;
      toast(t("m.diagExported", { path: r.path }), "ok");
    });
  },

  async exportAll() {
    await guard(async () => {
      const p = await invoke("export_all_pick_path");
      if (!p.picked) { toast(t("m.exportCanceled")); return; }
      openPwModal({ mode: "exportAll", path: p.path, count: p.count, onDone: () => actions.refresh() });
    });
  },

  async importFiles() {
    await guard(async () => {
      const p = await invoke("import_pick_files");
      if (!p.picked) return;
      const sealed = p.sealed || [];
      const preErrors = p.errors || [];
      if (sealed.length && !preErrors.length) {
        openPwModal({ mode: "import", files: sealed, preErrors, onDone: (rep) => actions.finishImport(rep) });
        return;
      }
      actions.finishImport({ added: [], skipped: [], errors: preErrors });
    });
  },

  finishImport(report) {
    if (report.added.length === 0 && report.skipped.length === 0) {
      toast(t("s.importNone"), "err", report.errors.join(t("common.listSep")) || undefined);
    } else {
      const parts = [];
      if (report.added.length) parts.push(t("s.importAdded", { count: report.added.length, names: report.added.join(t("common.listSep")) }));
      if (report.skipped.length) parts.push(t("s.importSkipped", { count: report.skipped.length }));
      if (report.errors.length) parts.push(t("s.importFailed", { count: report.errors.length }));
      parts.push(...(report.warnings || []));
      toast(parts[0], report.errors.length || report.warnings?.length ? "err" : "ok", parts.slice(1).join(t("common.listSep")));
    }
    refresh().then(render);
  },

  async browsePath() {
    await guard(async () => {
      const r = await invoke("pick_zcode_path");
      if (r.picked) {
        await invoke("set_zcode_path", { path: r.path });
        toast(t("s.pathUpdated"));
        await refresh(); render();
      }
    });
  },

  async savePath() {
    const input = document.querySelector(".settings input.zcode-path:not(.auth-proxy)");
    if (!input) return;
    const v = input.value.trim();
    await guard(async () => {
      await invoke("set_zcode_path", { path: v });
      toast(v ? t("s.pathUpdated") : t("s.pathAuto"));
      await refresh(); render();
    });
  },

  async toggleAuthProxy() {
    const input = document.querySelector(".settings input.auth-proxy");
    const url = (input?.value || "").trim() || state.auth_proxy_url || null;
    await guard(async () => {
      await invoke("set_auth_proxy", { on: !state.auth_proxy_on, url });
      await refresh(); render();
      toast(state.auth_proxy_on ? t("s.proxyOnToast") : t("s.proxyOffToast"), "ok", t("s.proxyOnDetail"));
    });
  },

  async saveProxy() {
    const input = document.querySelector(".settings input.auth-proxy");
    if (!input) return;
    await guard(async () => {
      await invoke("set_auth_proxy", { on: state.auth_proxy_on, url: input.value.trim() });
      await refresh(); render();
      toast(t("s.proxySaved"), "ok",
        state.auth_proxy_on ? t("s.proxySavedOn") : t("s.proxySavedOff"));
    });
  },
};

const toggle = (on, onclickAttr, label, desc) => `
  <div class="tog-row">
    <div class="tog-info"><div class="tog-label">${label}</div><div class="tog-desc">${desc}</div></div>
    <button class="toggle${on ? " on" : ""}" role="switch" aria-checked="${on}" aria-label="${label}" click="${onclickAttr}">
      <span class="knob"></span>
    </button>
  </div>`;

const langSeg = (cur) => `
  <div class="tog-row">
    <div class="tog-info"><div class="tog-label">${IS_MAC ? t("mac.language") : t("s.langLabel")}</div></div>
    <div class="lang-seg" role="radiogroup" aria-label="${t("s.langLabel")}">
      <button class="lang-opt${cur === "zh" ? " on" : ""}" role="radio" aria-checked="${cur === "zh"}" click="actions.setLang('zh')">${t("s.langZh")}</button>
      <button class="lang-opt${cur === "en" ? " on" : ""}" role="radio" aria-checked="${cur === "en"}" click="actions.setLang('en')">${t("s.langEn")}</button>
    </div>
  </div>`;

function render() {
  if (!state) {
    $app.innerHTML = `<div class="loading">LOADING</div>`;
    return;
  }
  const s = state;
  const input = document.querySelector(".settings input.auth-proxy");
  if (input) proxyDraft = input.value;
  document.title = `Z·SWITCH ${t("s.title")}`;
  if (IS_MAC) {
    renderMac(s);
    return;
  }
  $app.innerHTML = `
    <header class="topbar">
      <div class="wordmark">Z·SWITCH <span class="ver">/ ${t("s.title")}</span></div>
    </header>
    <section class="settings open">
      ${langSeg(s.language || "zh")}
      <label>BEHAVIOR · ${t("s.behaviorLabel")}</label>
      ${toggle(autostart, "actions.toggleAutostart()", t("s.autostart"), t("s.autostartDesc"))}
      ${toggle(s.launch_after_switch, "actions.toggleBehavior('launch')", t("s.launchAfter"), t("s.launchAfterDesc"))}
      ${toggle(s.close_to_tray, "actions.toggleBehavior('tray')", t("s.closeTray"), t("s.closeTrayDesc"))}
      ${toggle(s.hot_switch, "actions.toggleBehavior('hot')", t("s.hotSwitch"), t("s.hotSwitchDesc"))}
      ${toggle(s.activity_probe, "actions.toggleBehavior('probe')", t("s.activityProbe"), t("s.activityProbeDesc"))}
      ${toggle(s.claim_at_effective, "actions.toggleBehavior('atm')", t("s.claimAtEffective"), t("s.claimAtEffectiveDesc"))}
      <label style="margin-top:14px">${t("s.authLabel")}</label>
      <div class="tog-row">
        <div class="tog-info"><div class="tog-label">${t("s.loginMethod")}</div><div class="hint">${t("s.loginMethodHint")}</div></div>
        <div class="lang-seg" role="radiogroup" aria-label="${t("s.loginMethod")}">
          <button class="lang-opt${s.login_method === "browser" ? " on" : ""}" role="radio" aria-checked="${s.login_method === "browser"}" click="actions.setLoginMethod('browser')">${t("s.loginBrowser")}</button>
          <button class="lang-opt${s.login_method === "in-app" ? " on" : ""}" role="radio" aria-checked="${s.login_method === "in-app"}" click="actions.setLoginMethod('in-app')">${t("s.loginInApp")}</button>
        </div>
      </div>
      ${toggle(s.auth_proxy_on, "actions.toggleAuthProxy()", t("s.proxyToggle"), t("s.proxyToggleDesc"))}
      <div class="path-line" style="margin-top:6px">
        <input class="zcode-path auth-proxy" type="password" value="${esc(proxyDraft ?? s.auth_proxy_url ?? "")}" autocomplete="off" spellcheck="false" autocapitalize="off"
          aria-label="${t("s.proxyPh")}" placeholder="${t("s.proxyPh")}" keydown="onProxyKey(event)">
        <button class="btn-ghost" click="actions.saveProxy()">${t("common.save")}</button>
        <button class="btn-ghost" click="actions.testProxy()" ${proxyTesting ? "disabled" : ""}>${t(proxyTesting ? "diag.testing" : "diag.test")}</button>
      </div>
      <p class="diagnostic-hint">${t("diag.proxyHint")}</p>
      ${proxyError ? `<p class="diagnostic-warn" role="status">${t("diag.failed")}</p>` : connectivityHtml(proxyReport)}
      <label style="margin-top:14px">${t("s.libLabel")}</label>
      <div class="lib-row">
        <button class="btn-ghost has-ic" click="actions.importFiles()">${ic("import", 14)} ${t("s.importBtn")}</button>
        <button class="btn-ghost has-ic" click="actions.exportAll()" ${s.accounts.length ? "" : "disabled"}>${ic("exportAll", 14)} ${t("s.exportAllBtn")}</button>
        <button class="btn-ghost has-ic" click="actions.exportDiag()">${ic("export", 14)} ${t("s.diagExport")}</button>
      </div>
      <label style="margin-top:14px">${t("s.pathLabel")}</label>
      <div class="path-line">
        <input class="zcode-path" type="text" value="${esc(s.zcode_path)}" placeholder="C:\\Program Files\\ZCode\\ZCode.exe" keydown="onPathKey(event)">
        <button class="btn-ghost" click="actions.browsePath()">${t("s.browse")}</button>
        <button class="btn-ghost" click="actions.savePath()">${t("common.save")}</button>
      </div>
      <div class="hint">${t("s.hint")}</div>
      <label style="margin-top:14px">${t("diag.magpieTitle")}</label>
      <button class="btn-ghost" click="actions.magpieDiagnostics()" ${magpieBusy ? "disabled" : ""}>${t(magpieBusy ? "diag.loading" : "diag.refresh")}</button>
      ${magpieError ? `<p class="diagnostic-warn" role="status">${t("diag.failed")}</p>` : ""}
      ${magpieHtml(magpieDiagnostics, appVer)}
      <div class="gh-row"><a class="gh-link" href="https://github.com/pjpv/zcode-switch" target="_blank" rel="noopener" click="actions.openGitHub()">${t("s.githubLink")}</a>${appVer ? `<span class="ver">v${esc(appVer)}</span>` : ""}</div>
    </section>`;
}

// macOS：整窗外框是取样桌面的原生玻璃（.glass-backdrop），设置项按系统设置的分组样式排列
function renderMac(s) {
  $app.innerHTML = `
    <div class="glass-backdrop" data-glass="window" data-glass-source="desktop"></div>
    <header class="s-titlebar" data-tauri-drag-region="deep"></header>
    <section class="settings open">
      <div class="s-group-label">${t("mac.general")}</div>
      <div class="s-group">
        ${langSeg(s.language || "zh")}
        ${toggle(autostart, "actions.toggleAutostart()", t("s.autostart"), t("s.autostartDesc"))}
      </div>

      <div class="s-group-label">${t("s.behaviorLabel")}</div>
      <div class="s-group">
        ${toggle(s.launch_after_switch, "actions.toggleBehavior('launch')", t("s.launchAfter"), t("s.launchAfterDesc"))}
        ${toggle(s.close_to_tray, "actions.toggleBehavior('tray')", t("s.closeTray"), t("s.closeTrayDesc"))}
        ${toggle(s.hot_switch, "actions.toggleBehavior('hot')", t("s.hotSwitch"), t("s.hotSwitchDesc"))}
        ${toggle(s.activity_probe, "actions.toggleBehavior('probe')", t("s.activityProbe"), t("s.activityProbeDesc"))}
        ${toggle(s.claim_at_effective, "actions.toggleBehavior('atm')", t("s.claimAtEffective"), t("s.claimAtEffectiveDesc"))}
      </div>

      <div class="s-group-label">${t("mac.auth")}</div>
      <div class="s-group">
        ${toggle(s.auth_proxy_on, "actions.toggleAuthProxy()", t("s.proxyToggle"), t("s.proxyToggleDesc"))}
        <div class="path-line s-field">
          <input class="zcode-path auth-proxy" type="text" value="${esc(s.auth_proxy_url || "")}"
            placeholder="${t("s.proxyPh")}" keydown="onProxyKey(event)">
          <button class="btn-ghost" click="actions.saveProxy()">${t("common.save")}</button>
        </div>
      </div>

      <div class="s-group-label">${t("mac.accounts")}</div>
      <div class="s-group s-pad">
        <div class="lib-row">
          <button class="btn-ghost has-ic" click="actions.importFiles()">${ic("import", 14)} ${t("s.importBtn")}</button>
          <button class="btn-ghost has-ic" click="actions.exportAll()" ${s.accounts.length ? "" : "disabled"}>${ic("exportAll", 14)} ${t("s.exportAllBtn")}</button>
        </div>
      </div>

      <div class="s-group-label">${t("mac.path")}</div>
      <div class="s-group s-pad">
        <div class="path-line">
          <input class="zcode-path" type="text" value="${esc(s.zcode_path)}" placeholder="/Applications/ZCode.app" keydown="onPathKey(event)">
          <button class="btn-ghost" click="actions.browsePath()">${t("s.browse")}</button>
          <button class="btn-ghost" click="actions.savePath()">${t("common.save")}</button>
        </div>
      </div>

      <div class="hint">${t("s.hint")}</div>
      <div class="gh-row"><a class="gh-link" href="https://github.com/pjpv/zcode-switch" target="_blank" rel="noopener" click="actions.openGitHub()">${t("s.githubLink")}</a>${appVer ? `<span class="ver">v${esc(appVer)}</span>` : ""}</div>
    </section>`;
}

window.actions = actions;
window.onPathKey = (e) => { if (e.key === "Enter") actions.savePath(); };
window.onProxyKey = (e) => { if (e.key === "Enter") actions.saveProxy(); };
installDelegation();
initGlass();

listen("state-changed", () => {
  refresh().then(render).catch(() => {});
});

(async () => {
  try {
    appVer = await invoke("app_version").catch(() => "");
    await refresh();
    render();
    dismissSplash();
    actions.magpieDiagnostics();
  } catch (e) {
    $app.innerHTML = `<div class="loading" style="color:var(--red)">${t("common.loadFail", { e: esc(String(e)) })}</div>`;
    dismissSplash();
  }
})();
