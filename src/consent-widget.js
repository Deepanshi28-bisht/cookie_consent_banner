(function () {
  "use strict";

  let COOKIE_NAME = "cc_consent";
  let COOKIE_DAYS = 365;

  function setCookie(name, value, days) {
    let expires = new Date();
    expires.setTime(expires.getTime() + days * 24 * 60 * 60 * 1000);
    document.cookie =
      name +
      "=" +
      encodeURIComponent(value) +
      "; expires=" +
      expires.toUTCString() +
      "; path=/; SameSite=Lax";
  }

  function getCookie(name) {
    let match = document.cookie.match(new RegExp("(^|; )" + name + "=([^;]*)"));
    return match ? decodeURIComponent(match[2]) : null;
  }

  function deleteCookie(name) {
    document.cookie =
      name + "=; expires=Thu, 01 Jan 1970 00:00:00 UTC; path=/;";
  }

  function getConsent() {
    let raw = getCookie(COOKIE_NAME);
    return raw ? JSON.parse(raw) : null;
  }

  function saveConsent(consentObj) {
    setCookie(COOKIE_NAME, JSON.stringify(consentObj), COOKIE_DAYS);
  }

  // Figure out where this script file lives, so config.json and the
  // stylesheet can be found relative to it (not relative to whatever
  // page includes it).
  //
  // Read the tag's attributes right away: document.currentScript is null
  // inside callbacks, after an await, and for type="module" scripts.
  let scriptEl = document.currentScript;
  let baseUrl = scriptEl ? scriptEl.src.replace(/[^/]+$/, "") : "./";
  let CONFIG_URL = baseUrl + "config.json";
  let CSS_URL = baseUrl + "cookie-banner.css";

  // The site owner copies their Site ID from the Auth Service dashboard and
  // pastes it into the script tag:
  //   <script src=".../consent-widget.js" data-site-id="aB3xK9_qLm2p"
  //           data-api="https://YOUR-AUTH-SERVICE-DOMAIN"></script>
  // Set DEFAULT_API_BASE once the Auth Service has a production URL, so
  // owners can leave out data-api.
  let DEFAULT_API_BASE = "";
  let SITE_ID = scriptEl ? scriptEl.getAttribute("data-site-id") : null;
  let API_BASE = (
    (scriptEl && scriptEl.getAttribute("data-api")) ||
    DEFAULT_API_BASE
  ).replace(/\/+$/, "");

  // Used only if config.json itself can't be loaded.
  let DEFAULT_CONFIG = {
    banner: {
      title: "We value your privacy",
      message:
        'We use cookies to enhance your browsing experience, serve personalised content, and analyse our traffic. By clicking "Accept All", you consent to our use of cookies.',
      privacyPolicyUrl: "/privacy-policy",
      privacyPolicyText: "Privacy Policy",
    },
    categories: [
      {
        id: "necessary",
        name: "Necessary",
        description: "Required for the site to work.",
        required: true,
        cookies: [],
      },
    ],
  };

  // How the banner is laid out. Published from the Auth Service dashboard's
  // Layout tab and sent with the categories; config.json "layout" is the
  // fallback when the API can't be reached. Keep these lists in step with
  // POSITIONS_BY_TYPE in the Auth Service's bannerSettings.model.js.
  let POSITIONS_BY_TYPE = {
    box: ["bottom-left", "bottom-right"],
    banner: ["bottom", "top"],
    popup: ["center"],
  };
  let PREFERENCE_CENTER_TYPES = ["center", "sidebar", "pushdown"];
  let DEFAULT_LAYOUT = {
    noticeType: "banner",
    position: "bottom",
    preferenceCenter: "center",
    categoriesOnFirstLayer: false,
  };

  // Drops anything unknown so a bad value can't produce a broken banner.
  function normalizeLayout(layout) {
    layout = layout || {};
    let noticeType = POSITIONS_BY_TYPE[layout.noticeType]
      ? layout.noticeType
      : DEFAULT_LAYOUT.noticeType;
    let positions = POSITIONS_BY_TYPE[noticeType];
    return {
      noticeType: noticeType,
      position: positions.indexOf(layout.position) !== -1 ? layout.position : positions[0],
      preferenceCenter:
        PREFERENCE_CENTER_TYPES.indexOf(layout.preferenceCenter) !== -1
          ? layout.preferenceCenter
          : DEFAULT_LAYOUT.preferenceCenter,
      categoriesOnFirstLayer: layout.categoriesOnFirstLayer === true,
    };
  }

  // Colours from the dashboard's Colours tab:
  //   { theme, notice: { acceptBackground: "#.." }, preference: {...}, revisit: {...} }
  // Each becomes a CSS variable such as --cky-notice-accept-background,
  // which cookie-banner.css reads (with the old look as fallback). Same
  // names as the Auth Service's preview, so the two always match.
  let HEX_COLOR = /^#[0-9a-f]{6}$/i;

  function colorsToCss(colors) {
    let declarations = "";
    ["notice", "preference", "revisit"].forEach(function (section) {
      let values = (colors && colors[section]) || {};
      Object.keys(values).forEach(function (key) {
        // Only ever write #rrggbb into the page's CSS.
        if (!HEX_COLOR.test(values[key])) return;
        let name = key.replace(/[A-Z]/g, function (c) {
          return "-" + c.toLowerCase();
        });
        declarations += "--cky-" + section + "-" + name + ":" + values[key] + ";";
      });
    });
    return declarations;
  }

  // One <style> tag holding the variables, scoped to the widget's own
  // elements so the host page's styles are never touched.
  function applyColors(colors) {
    let css = colorsToCss(colors);
    let style = document.getElementById("cwgt-colors");
    if (!css) {
      if (style) style.remove();
      return;
    }
    if (!style) {
      style = document.createElement("style");
      style.id = "cwgt-colors";
      document.head.appendChild(style);
    }
    style.textContent =
      "#cwgt-banner,#cwgt-overlay,#cwgt-floating-icon{" + css + "}";
  }

  function loadLocalConfig() {
    return fetch(CONFIG_URL)
      .then(function (res) {
        if (!res.ok) throw new Error("config.json request failed (" + res.status + ")");
        return res.json();
      })
      .catch(function (err) {
        console.warn("[consent-widget] using built-in config:", err.message);
        return DEFAULT_CONFIG;
      });
  }

  // GET {API_BASE}/api/public/categories/{SITE_ID}
  // -> { success, data: { categories: [{ key, label, description, order }], layout } }
  // No credentials: the endpoint is public and sends Access-Control-Allow-Origin: *.
  function loadRemoteCategories() {
    if (!SITE_ID) return Promise.reject(new Error("data-site-id is missing"));
    if (!API_BASE) return Promise.reject(new Error("data-api is missing"));

    return fetch(
      API_BASE + "/api/public/categories/" + encodeURIComponent(SITE_ID)
    )
      .then(function (res) {
        if (res.status === 404) throw new Error("Unknown site id: " + SITE_ID);
        if (!res.ok) throw new Error("Categories request failed (" + res.status + ")");
        return res.json();
      })
      .then(function (body) {
        let list = body && body.data && body.data.categories;
        if (!list || !list.length) throw new Error("No categories returned");
        return { categories: list, layout: body.data.layout, colors: body.data.colors };
      });
  }

  // Turn API categories into the shape the widget renders. The owner's
  // label/description come from the API; the cookie list for each category
  // still comes from config.json, matched by key. "necessary" is always on.
  function mergeCategories(remote, localCategories) {
    let localById = {};
    localCategories.forEach(function (cat) {
      localById[cat.id] = cat;
    });

    return remote
      .slice()
      .sort(function (a, b) {
        return (a.order || 0) - (b.order || 0);
      })
      .map(function (cat) {
        let local = localById[cat.key] || {};
        return {
          id: cat.key,
          name: cat.label || local.name || cat.key,
          description: cat.description || local.description || "",
          required: cat.key === "necessary",
          cookies: local.cookies || [],
        };
      });
  }

  function loadConfig() {
    return loadLocalConfig().then(function (config) {
      config.layout = normalizeLayout(config.layout);
      if (!SITE_ID) return config;

      return loadRemoteCategories()
        .then(function (remote) {
          config.categories = mergeCategories(remote.categories, config.categories);
          // Older Auth Service versions send no layout: keep config.json's.
          if (remote.layout) config.layout = normalizeLayout(remote.layout);
          if (remote.colors) config.colors = remote.colors;
          return config;
        })
        .catch(function (err) {
          console.warn("[consent-widget] using config.json categories:", err.message);
          return config;
        });
    });
  }

  function loadStylesheet() {
    if (document.querySelector('link[href="' + CSS_URL + '"]')) return;
    let link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = CSS_URL;
    document.head.appendChild(link);
  }

  function allowAllConsent(config) {
    let consent = {};
    config.categories.forEach(function (cat) {
      consent[cat.id] = true;
    });
    return consent;
  }

  function necessaryOnlyConsent(config) {
    let consent = {};
    config.categories.forEach(function (cat) {
      consent[cat.id] = !!cat.required;
    });
    return consent;
  }

  function createBannerElement(config) {
    let layout = config.layout;
    let banner = document.createElement("div");
    banner.id = "cwgt-banner";
    banner.className =
      "cwgt-banner cwgt-banner--" + layout.noticeType + " cwgt-pos-" + layout.position;
    banner.setAttribute("role", "dialog");
    banner.setAttribute("aria-label", "Cookie consent");

    // With categories on the first layer the visitor ticks them right here,
    // so "Customise" becomes "Save" (the floating icon still opens the
    // full preference centre later).
    let secondaryButton = layout.categoriesOnFirstLayer
      ? '<button type="button" class="cwgt-btn cwgt-btn--customise" id="cwgt-save">Save</button>'
      : '<button type="button" class="cwgt-btn cwgt-btn--customise" id="cwgt-customise" aria-expanded="false">Customise</button>';

    banner.innerHTML =
      '<div class="cwgt-banner__main">' +
      '<div class="cwgt-banner__content">' +
      '<h2 class="cwgt-banner__title"></h2>' +
      '<p class="cwgt-banner__message"></p>' +
      "</div>" +
      '<div class="cwgt-banner__actions">' +
      secondaryButton +
      '<button type="button" class="cwgt-btn cwgt-btn--reject" id="cwgt-reject">Reject All</button>' +
      '<button type="button" class="cwgt-btn cwgt-btn--accept" id="cwgt-accept">Accept All</button>' +
      "</div>" +
      "</div>";

    if (layout.categoriesOnFirstLayer) {
      banner.appendChild(buildInlineCategories(config));
    }

    banner.querySelector(".cwgt-banner__title").textContent = config.banner.title;

    let messageEl = banner.querySelector(".cwgt-banner__message");
    messageEl.textContent = config.banner.message + " ";

    let link = document.createElement("a");
    link.href = config.banner.privacyPolicyUrl;
    link.className = "cwgt-banner__link";
    link.textContent = config.banner.privacyPolicyText;
    messageEl.appendChild(link);

    return banner;
  }

  // Checkboxes shown in the banner itself when categoriesOnFirstLayer is on.
  function buildInlineCategories(config) {
    let wrap = document.createElement("div");
    wrap.className = "cwgt-banner__categories";
    config.categories.forEach(function (cat) {
      let label = document.createElement("label");
      label.className = "cwgt-inline-category";
      let input = document.createElement("input");
      input.type = "checkbox";
      input.checked = !!cat.required;
      input.disabled = !!cat.required;
      if (!cat.required) input.setAttribute("data-category", cat.id);
      label.appendChild(input);
      label.appendChild(document.createTextNode(cat.name));
      wrap.appendChild(label);
    });
    return wrap;
  }

  // Removes the banner and, for the "popup" notice type, its backdrop.
  function removeBanner() {
    let banner = document.getElementById("cwgt-banner");
    if (banner) banner.remove();
    let backdrop = document.getElementById("cwgt-backdrop");
    if (backdrop) backdrop.remove();
  }

  function finishBanner(consentObj) {
    saveConsent(consentObj);
    closePopup();
    removeBanner();
    updateFloatingIcon();
  }

  function showBanner(config) {
    let banner = createBannerElement(config);

    // A "popup" notice sits in the middle of the page over a dimmed backdrop.
    if (config.layout.noticeType === "popup") {
      let backdrop = document.createElement("div");
      backdrop.id = "cwgt-backdrop";
      backdrop.className = "cwgt-backdrop";
      document.body.appendChild(backdrop);
    }
    document.body.appendChild(banner);

    banner.querySelector("#cwgt-accept").addEventListener("click", function () {
      finishBanner(allowAllConsent(config));
    });

    banner.querySelector("#cwgt-reject").addEventListener("click", function () {
      finishBanner(necessaryOnlyConsent(config));
    });

    let saveButton = banner.querySelector("#cwgt-save");
    if (saveButton) {
      saveButton.addEventListener("click", function () {
        finishBanner(readTogglesAsConsent(banner, config));
      });
    }

    let customiseButton = banner.querySelector("#cwgt-customise");
    if (customiseButton) {
      customiseButton.addEventListener("click", function () {
        if (config.layout.preferenceCenter === "pushdown") {
          togglePushdown(banner, customiseButton, config);
        } else {
          openPopup(config);
        }
      });
    }
  }

  // "Push down" preference centre: the categories open inside the banner
  // itself instead of in a separate dialog.
  function togglePushdown(banner, button, config) {
    let panel = banner.querySelector(".cwgt-banner__pushdown");
    if (panel) {
      panel.remove();
      button.textContent = "Customise";
      button.setAttribute("aria-expanded", "false");
      return;
    }

    panel = document.createElement("div");
    panel.className = "cwgt-banner__pushdown";
    config.categories.forEach(function (cat) {
      panel.appendChild(buildCategoryRow(cat, getConsent()));
    });
    panel.appendChild(buildPreferenceFooter(panel, config, finishBanner));
    banner.appendChild(panel);

    button.textContent = "Hide preferences";
    button.setAttribute("aria-expanded", "true");
  }

  // Reject All / Save My Preferences / Accept All, reading toggles from `container`.
  function buildPreferenceFooter(container, config, onDone) {
    let footer = document.createElement("div");
    footer.className = "cwgt-popup__footer";
    footer.innerHTML =
      '<button type="button" class="cwgt-btn cwgt-btn--reject" data-action="reject">Reject All</button>' +
      '<button type="button" class="cwgt-btn cwgt-btn--save" data-action="save">Save My Preferences</button>' +
      '<button type="button" class="cwgt-btn cwgt-btn--accept" data-action="accept">Accept All</button>';

    footer.addEventListener("click", function (e) {
      let button = e.target.closest("[data-action]");
      if (!button) return;
      let action = button.getAttribute("data-action");
      if (action === "accept") onDone(allowAllConsent(config));
      else if (action === "reject") onDone(necessaryOnlyConsent(config));
      else onDone(readTogglesAsConsent(container, config));
    });
    return footer;
  }

  function buildCategoryRow(cat, currentConsent) {
    var row = document.createElement("div");
    row.className = "cwgt-category";

    var checked = currentConsent ? !!currentConsent[cat.id] : !!cat.required;

    var toggleHtml;
    if (cat.required) {
      toggleHtml =
        '<span class="cwgt-category__always-active">Always Active</span>';
    } else {
      toggleHtml =
        '<label class="cwgt-toggle">' +
        '<input type="checkbox"' +
        (checked ? " checked" : "") +
        ">" +
        '<span class="cwgt-toggle__slider"></span>' +
        "</label>";
    }

    row.innerHTML =
      '<div class="cwgt-category__row">' +
      '<span><span class="cwgt-category__chevron">&#9656;</span>' +
      '<span class="cwgt-category__name"></span></span>' +
      toggleHtml +
      "</div>" +
      '<p class="cwgt-category__desc"></p>' +
      '<div class="cwgt-category__cookies"></div>';

    let toggleInput = row.querySelector(".cwgt-toggle input");
    if (toggleInput) toggleInput.setAttribute("data-category", cat.id);

    row.querySelector(".cwgt-category__name").textContent = cat.name;
    row.querySelector(".cwgt-category__desc").textContent = cat.description;

    var cookiesEl = row.querySelector(".cwgt-category__cookies");
    var chevronEl = row.querySelector(".cwgt-category__chevron");

    (cat.cookies || []).forEach(function (cookie) {
      var cookieRow = document.createElement("div");
      cookieRow.className = "cwgt-cookie-row";
      cookieRow.innerHTML =
        "<div><strong>Name:</strong> </div>" +
        "<div><strong>Duration:</strong> </div>" +
        "<div><strong>Description:</strong> </div>";
      var fields = cookieRow.querySelectorAll("div");
      fields[0].appendChild(document.createTextNode(cookie.name));
      fields[1].appendChild(document.createTextNode(cookie.duration));
      fields[2].appendChild(document.createTextNode(cookie.description));
      cookiesEl.appendChild(cookieRow);
    });

    row
      .querySelector(".cwgt-category__row")
      .addEventListener("click", function (e) {
        if (e.target.closest(".cwgt-toggle")) return;
        cookiesEl.classList.toggle("cwgt-open");
        chevronEl.classList.toggle("cwgt-open");
      });

    return row;
  }

  function readTogglesAsConsent(popup, config) {
    let consent = {};
    config.categories.forEach(function (cat) {
      if (cat.required) {
        consent[cat.id] = true;
        return;
      }
      let input = Array.prototype.find.call(
        popup.querySelectorAll("input[data-category]"),
        function (el) {
          return el.getAttribute("data-category") === cat.id;
        }
      );
      consent[cat.id] = !!(input && input.checked);
    });
    return consent;
  }

  function closePopup() {
    let overlay = document.getElementById("cwgt-overlay");
    if (overlay) overlay.remove();
  }

  function openPopup(config) {
    if (document.getElementById("cwgt-overlay")) return;

    let currentConsent = getConsent();

    // "pushdown" only works while the banner is on screen; from the
    // floating icon it opens as a centred dialog instead.
    let style = config.layout.preferenceCenter === "sidebar" ? "sidebar" : "center";

    let overlay = document.createElement("div");
    overlay.id = "cwgt-overlay";
    overlay.className = "cwgt-overlay cwgt-overlay--" + style;

    let popup = document.createElement("div");
    popup.className = "cwgt-popup cwgt-popup--" + style;
    popup.setAttribute("role", "dialog");
    popup.setAttribute("aria-modal", "true");

    popup.innerHTML =
      '<div class="cwgt-popup__header">' +
      "<h2>Customise Consent Preferences</h2>" +
      '<button type="button" class="cwgt-popup__close" aria-label="Close">&times;</button>' +
      "</div>" +
           '<div class="cwgt-popup__body">' +
        '<div class="cwgt-popup__intro">' +
          "<p>We use cookies to help you navigate efficiently and perform certain functions. You will find detailed information about all cookies under each consent category below.</p>" +
          '<div class="cwgt-popup__intro-more" style="display:none;">' +
            '<p>The cookies that are categorised as "Necessary" are stored on your browser as they are essential for enabling the basic functionalities of the site.</p>' +
            "<p>We also use third-party cookies that help us analyse how you use this website, store your preferences, and provide the content and advertisements that are relevant to you. These cookies will only be stored in your browser with your prior consent.</p>" +
            "<p>You can choose to enable or disable some or all of these cookies but disabling some of them may affect your browsing experience.</p>" +
          "</div>" +
          '<a class="cwgt-popup__intro-toggle">Show more</a>' +
        "</div>" +
      "</div>";

    let body = popup.querySelector(".cwgt-popup__body");
    config.categories.forEach(function (cat) {
      body.appendChild(buildCategoryRow(cat, currentConsent));
    });

      popup
      .querySelector(".cwgt-popup__intro-toggle")
      .addEventListener("click", function (e) {
        var more = popup.querySelector(".cwgt-popup__intro-more");
        var isHidden = more.style.display === "none";
        more.style.display = isHidden ? "block" : "none";
        e.target.textContent = isHidden ? "Show less" : "Show more";
      });


    overlay.appendChild(popup);
    document.body.appendChild(overlay);

    popup.appendChild(buildPreferenceFooter(popup, config, finishBanner));

    popup
      .querySelector(".cwgt-popup__close")
      .addEventListener("click", closePopup);

    overlay.addEventListener("click", function (e) {
      if (e.target === overlay) closePopup();
    });

    document.addEventListener("keydown", function escHandler(e) {
      if (e.key === "Escape") {
        closePopup();
        document.removeEventListener("keydown", escHandler);
      }
    });
  }

  function getOrCreateFloatingIcon() {
    let icon = document.getElementById("cwgt-floating-icon");
    if (icon) return icon;

    icon = document.createElement("button");
    icon.type = "button";
    icon.id = "cwgt-floating-icon";
    icon.className = "cwgt-floating-icon";
    icon.setAttribute("aria-label", "Cookie preferences");
    icon.style.display = "none";
    // An SVG, not the 🍪 emoji, so the "Icon" colour from the dashboard applies.
    icon.innerHTML =
      '<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" fill="currentColor">' +
      '<path d="M12 2a10 10 0 1 0 10 10 4 4 0 0 1-5-5 4 4 0 0 1-5-5Zm-3.5 7a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3Zm6 6a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3Zm-7 1a1 1 0 1 1 0 2 1 1 0 0 1 0-2Z"/></svg>';
    document.body.appendChild(icon);
    return icon;
  }

  function updateFloatingIcon() {
    let icon = getOrCreateFloatingIcon();
    icon.style.display = getConsent() ? "flex" : "none";
  }

  function setupFloatingIcon(config) {
    let icon = getOrCreateFloatingIcon();
    icon.addEventListener("click", function () {
      openPopup(config);
    });
  }

  function init() {
    loadStylesheet();
    loadConfig().then(function (config) {
      applyColors(config.colors);
      if (!getConsent()) {
        showBanner(config);
      }
      setupFloatingIcon(config);
      updateFloatingIcon();
    });
  }

  document.addEventListener("DOMContentLoaded", init);
})();
