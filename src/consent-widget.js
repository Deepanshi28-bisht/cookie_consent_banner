(function () {
  "use strict";

  let COOKIE_NAME = "cc_consent";

  // General tab: which law the banner follows, how long consent lasts, and
  // whether the page reloads once the visitor chooses. Replaced by the
  // site's values in init(); config.json-only sites keep these.
  let DEFAULT_GENERAL = {
    consentTemplate: "gdpr", // "gdpr" (opt-in) | "us" (opt-out) | "gdpr_us" (by visitor region)
    geoTarget: "worldwide",  // "worldwide" | "us" | "countries": who sees the banner at all
    geoCountries: [],        // ISO codes, with geoTarget "countries"
    geoTimeZones: [],        // their time zones, sent by the API
    showBanner: true,
    consentExpiryDays: 365,
    reloadOnConsent: false,
  };
  let general = DEFAULT_GENERAL;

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
    setCookie(COOKIE_NAME, JSON.stringify(consentObj), general.consentExpiryDays);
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

  // Optional script-tag overrides, mainly for testing:
  //   data-region="us" | "eu"  : which banner "GDPR & US State Laws" shows
  //   data-country="DE"        : treat the visitor as being in this country
  let REGION_OVERRIDE = ((scriptEl && scriptEl.getAttribute("data-region")) || "").toLowerCase();
  let COUNTRY_OVERRIDE = ((scriptEl && scriptEl.getAttribute("data-country")) || "").toUpperCase();

  // No IP lookup, so the browser's time zone decides. Same list as the Auth
  // Service's banner.js, legacy names included.
  let US_TIME_ZONE = /^(America\/(New_York|Detroit|Chicago|Denver|Phoenix|Los_Angeles|Anchorage|Juneau|Sitka|Metlakatla|Yakutat|Nome|Adak|Boise|Menominee|Indiana\/[A-Za-z_]+|Kentucky\/[A-Za-z_]+|North_Dakota\/[A-Za-z_]+|Indianapolis|Louisville)|Pacific\/Honolulu|US\/[A-Za-z_-]+)$/;

  function visitorTimeZone() {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || "";
    } catch (e) {
      return "";
    }
  }

  function isUsVisitor() {
    if (REGION_OVERRIDE === "us") return true;
    if (REGION_OVERRIDE === "eu") return false;
    if (COUNTRY_OVERRIDE) return COUNTRY_OVERRIDE === "US";
    return US_TIME_ZONE.test(visitorTimeZone());
  }

  // Geo-target: does this visitor get a banner at all?
  // An unknown zone (e.g. plain "UTC") counts as outside a US or country target.
  function isInGeoTarget(settings) {
    if (settings.geoTarget === "us") return isUsVisitor();
    if (settings.geoTarget === "countries") {
      if (COUNTRY_OVERRIDE) return settings.geoCountries.indexOf(COUNTRY_OVERRIDE) !== -1;
      return settings.geoTimeZones.indexOf(visitorTimeZone()) !== -1;
    }
    return true;
  }

  // Unknown template -> gdpr; unknown geo-target -> worldwide; expiry a whole
  // number from 1 to 3650, else 365; showBanner is on unless exactly false.
  function normalizeGeneral(value) {
    value = value || {};
    let days = value.consentExpiryDays;
    let strings = function (list) {
      return Array.isArray(list)
        ? list.filter(function (s) {
            return typeof s === "string";
          })
        : [];
    };
    return {
      consentTemplate:
        ["gdpr", "us", "gdpr_us"].indexOf(value.consentTemplate) !== -1
          ? value.consentTemplate
          : DEFAULT_GENERAL.consentTemplate,
      geoTarget:
        ["worldwide", "us", "countries"].indexOf(value.geoTarget) !== -1
          ? value.geoTarget
          : DEFAULT_GENERAL.geoTarget,
      geoCountries: strings(value.geoCountries).map(function (c) {
        return c.toUpperCase();
      }),
      geoTimeZones: strings(value.geoTimeZones),
      showBanner: value.showBanner !== false,
      consentExpiryDays:
        Number.isInteger(days) && days >= 1 && days <= 3650
          ? days
          : DEFAULT_GENERAL.consentExpiryDays,
      reloadOnConsent: value.reloadOnConsent === true,
    };
  }

  // "gdpr":    opt-in, Accept / Reject / Customise.
  // "us":      opt-out, everything on until the visitor says "Do Not Sell".
  // "gdpr_us": US visitors get "us", everyone else "gdpr" (as in CookieYes).
  function consentMode(settings) {
    if (settings.consentTemplate === "us") return "us";
    if (settings.consentTemplate === "gdpr_us" && isUsVisitor()) return "us";
    return "gdpr";
  }

  // Footer links may call this before the config loads, or when the banner
  // is hidden for this visitor. init() replaces it.
  window.revisitCkyConsent = function () {};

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

  // Banner text, published from the Auth Service dashboard's Content tab
  // and sent with the categories as `content`. These defaults are used for
  // any field the API (or config.json) leaves out.
  let DEFAULT_CONTENT = {
    notice: {
      title: "We value your privacy",
      message:
        'We use cookies to enhance your browsing experience, serve personalised content, and analyse our traffic. By clicking "Accept All", you consent to our use of cookies.',
      privacyLinkText: "Privacy Policy",
      privacyLinkUrl: "",
      acceptLabel: "Accept All",
      acceptEnabled: true,
      rejectLabel: "Reject All",
      rejectEnabled: true,
      customiseLabel: "Customise",
      customiseEnabled: true,
      closeButton: false,
    },
    preference: {
      title: "Customise Consent Preferences",
      overview:
        "We use cookies to help you navigate efficiently and perform certain functions. You will find detailed information about all cookies under each consent category below.",
      saveLabel: "Save My Preferences",
      showMoreLabel: "Show more",
      showLessLabel: "Show less",
    },
    cookieList: {
      cookieHeading: "Cookie",
      durationHeading: "Duration",
      descriptionHeading: "Description",
      emptyText: "No cookies to display.",
    },
    revisit: {
      enabled: true,
      position: "left",
      hoverText: "Consent Preferences",
    },
    // Used only by the US State Laws (opt-out) notice.
    optOut: {
      linkLabel: "Do Not Sell or Share My Personal Information",
      title: "Opt-out Preferences",
      description:
        "We use third-party cookies that help us analyse how you use this website, store your preferences, and provide the content and advertisements that are relevant to you. You can opt out of the sale or sharing of your personal information by ticking the box below and saving.",
      cancelLabel: "Cancel",
    },
  };

  // Fields that may legitimately be blank (no URL = no policy link).
  let BLANK_ALLOWED = { privacyLinkUrl: true };

  // Copies over each known field whose type matches the default; anything
  // unknown, mistyped or blank falls back to the default.
  function normalizeContent(content) {
    let result = {};
    Object.keys(DEFAULT_CONTENT).forEach(function (section) {
      let defaults = DEFAULT_CONTENT[section];
      let values = (content && content[section]) || {};
      result[section] = {};
      Object.keys(defaults).forEach(function (key) {
        let value = values[key];
        let ok =
          typeof value === typeof defaults[key] &&
          (typeof value !== "string" || value.trim() !== "" || BLANK_ALLOWED[key]);
        result[section][key] = ok ? value : defaults[key];
      });
    });
    if (result.revisit.position !== "right") result.revisit.position = "left";
    return result;
  }

  // Older config.json files use `banner: { title, message, privacyPolicyUrl,
  // privacyPolicyText }`; map that onto content.notice.
  function contentFromLegacyBanner(banner) {
    if (!banner) return {};
    return {
      notice: {
        title: banner.title,
        message: banner.message,
        privacyLinkText: banner.privacyPolicyText,
        privacyLinkUrl: banner.privacyPolicyUrl,
      },
    };
  }

  // Only http(s) links (absolute or relative to the page) are used as hrefs.
  function safeUrl(url) {
    if (!url) return "";
    try {
      let parsed = new URL(url, window.location.href);
      return /^https?:$/.test(parsed.protocol) ? parsed.href : "";
    } catch (e) {
      return "";
    }
  }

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
        return {
          categories: list,
          layout: body.data.layout,
          colors: body.data.colors,
          content: body.data.content,
          general: body.data.general,
        };
      });
  }

  // Turn API categories into the shape the widget renders. Label,
  // description and cookie list come from the API; config.json fills in
  // only what an older API leaves out (matched by key). "necessary" is
  // always on.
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
          cookies: Array.isArray(cat.cookies) ? cat.cookies : local.cookies || [],
        };
      });
  }

  function loadConfig() {
    return loadLocalConfig().then(function (config) {
      config.layout = normalizeLayout(config.layout);
      config.content = normalizeContent(config.content || contentFromLegacyBanner(config.banner));
      config.general = normalizeGeneral(config.general);
      if (!SITE_ID) return config;

      return loadRemoteCategories()
        .then(function (remote) {
          if (remote.general) config.general = normalizeGeneral(remote.general);
          config.categories = mergeCategories(remote.categories, config.categories);
          // Older Auth Service versions send no layout: keep config.json's.
          if (remote.layout) config.layout = normalizeLayout(remote.layout);
          if (remote.colors) config.colors = remote.colors;
          if (remote.content) config.content = normalizeContent(remote.content);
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

  function createButton(className, id, label) {
    let button = document.createElement("button");
    button.type = "button";
    button.className = "cwgt-btn " + className;
    button.id = id;
    button.textContent = label;
    return button;
  }

  function createBannerElement(config) {
    let layout = config.layout;
    let notice = config.content.notice;
    let isUs = config.mode === "us";
    // A US notice has no buttons, so it always gets the [X] to dismiss it.
    let hasClose = isUs || notice.closeButton;
    let banner = document.createElement("div");
    banner.id = "cwgt-banner";
    banner.className =
      "cwgt-banner cwgt-banner--" + layout.noticeType + " cwgt-pos-" + layout.position;
    if (hasClose) banner.className += " cwgt-banner--has-close";
    banner.setAttribute("role", "dialog");
    banner.setAttribute("aria-label", notice.title);

    banner.innerHTML =
      '<div class="cwgt-banner__main">' +
      '<div class="cwgt-banner__content">' +
      '<h2 class="cwgt-banner__title"></h2>' +
      '<p class="cwgt-banner__message"></p>' +
      "</div>" +
      '<div class="cwgt-banner__actions"></div>' +
      "</div>";

    // With categories on the first layer the visitor ticks them right here,
    // so "Customise" becomes "Save" (the floating icon still opens the
    // full preference centre later). Save is always shown there, since the
    // ticks would be useless without it.
    // US State Laws (opt-out): no Accept / Reject / Customise; the "Do Not
    // Sell" link below the message is the only choice.
    let actions = banner.querySelector(".cwgt-banner__actions");
    if (isUs) {
      actions.remove();
    } else if (layout.categoriesOnFirstLayer) {
      actions.appendChild(createButton("cwgt-btn--customise", "cwgt-save", "Save"));
    } else if (notice.customiseEnabled) {
      let customise = createButton("cwgt-btn--customise", "cwgt-customise", notice.customiseLabel);
      customise.setAttribute("aria-expanded", "false");
      actions.appendChild(customise);
    }
    if (notice.rejectEnabled) {
      actions.appendChild(createButton("cwgt-btn--reject", "cwgt-reject", notice.rejectLabel));
    }
    if (notice.acceptEnabled) {
      actions.appendChild(createButton("cwgt-btn--accept", "cwgt-accept", notice.acceptLabel));
    }
    if (actions.isConnected && !actions.children.length) actions.remove();

    if (!isUs && layout.categoriesOnFirstLayer) {
      banner.appendChild(buildInlineCategories(config));
    }

    if (hasClose) {
      let close = document.createElement("button");
      close.type = "button";
      close.id = "cwgt-close";
      close.className = "cwgt-banner__close";
      close.setAttribute("aria-label", "Close");
      close.innerHTML = "&times;";
      banner.appendChild(close);
    }

    banner.querySelector(".cwgt-banner__title").textContent = notice.title;

    let messageEl = banner.querySelector(".cwgt-banner__message");
    messageEl.textContent = notice.message;

    appendPolicyLink(messageEl, notice);

    if (isUs) {
      let dns = document.createElement("button");
      dns.type = "button";
      dns.id = "cwgt-optout-link";
      dns.className = "cwgt-banner__dns";
      dns.textContent = config.content.optOut.linkLabel;
      messageEl.appendChild(document.createElement("br"));
      messageEl.appendChild(dns);
    }

    return banner;
  }

  // " Cookie Policy" after the text. No URL set in the dashboard means no link.
  function appendPolicyLink(el, notice) {
    let href = safeUrl(notice.privacyLinkUrl);
    if (!href) return;
    el.appendChild(document.createTextNode(" "));
    let link = document.createElement("a");
    link.href = href;
    link.className = "cwgt-banner__link";
    link.textContent = notice.privacyLinkText;
    el.appendChild(link);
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
    if (general.reloadOnConsent) {
      window.location.reload();
      return;
    }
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

    let acceptButton = banner.querySelector("#cwgt-accept");
    if (acceptButton) {
      acceptButton.addEventListener("click", function () {
        finishBanner(allowAllConsent(config));
      });
    }

    let rejectButton = banner.querySelector("#cwgt-reject");
    if (rejectButton) {
      rejectButton.addEventListener("click", function () {
        finishBanner(necessaryOnlyConsent(config));
      });
    }

    // Closing the notice without choosing:
    //   GDPR: counts as "necessary only", so nothing optional is set
    //         without a clear yes.
    //   US:   keeps the opt-out defaults, so everything stays allowed.
    let closeButton = banner.querySelector("#cwgt-close");
    if (closeButton) {
      closeButton.addEventListener("click", function () {
        finishBanner(
          config.mode === "us" ? allowAllConsent(config) : necessaryOnlyConsent(config)
        );
      });
    }

    let optOutLink = banner.querySelector("#cwgt-optout-link");
    if (optOutLink) {
      optOutLink.addEventListener("click", function () {
        openOptOut(config);
      });
    }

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
      button.textContent = config.content.notice.customiseLabel;
      button.setAttribute("aria-expanded", "false");
      return;
    }

    panel = document.createElement("div");
    panel.className = "cwgt-banner__pushdown";
    config.categories.forEach(function (cat) {
      panel.appendChild(buildCategoryRow(cat, getConsent(), config.content));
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
    // The notice's Accept/Reject labels are reused here. All three buttons
    // stay in the preference centre even if the notice hides one.
    let content = config.content;
    [
      ["cwgt-btn--reject", "reject", content.notice.rejectLabel],
      ["cwgt-btn--save", "save", content.preference.saveLabel],
      ["cwgt-btn--accept", "accept", content.notice.acceptLabel],
    ].forEach(function (spec) {
      let button = document.createElement("button");
      button.type = "button";
      button.className = "cwgt-btn " + spec[0];
      button.setAttribute("data-action", spec[1]);
      button.textContent = spec[2];
      footer.appendChild(button);
    });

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

  function buildCategoryRow(cat, currentConsent, content) {
    let labels = content.cookieList;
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

    let cookies = (cat.cookies || []).filter(function (cookie) {
      return cookie && typeof cookie === "object";
    });

    cookies.forEach(function (cookie) {
      var cookieRow = document.createElement("div");
      cookieRow.className = "cwgt-cookie-row";
      [
        [labels.cookieHeading, cookie.name],
        [labels.durationHeading, cookie.duration],
        [labels.descriptionHeading, cookie.description],
      ].forEach(function (field) {
        let line = document.createElement("div");
        let heading = document.createElement("strong");
        heading.textContent = field[0] + ":";
        line.appendChild(heading);
        line.appendChild(document.createTextNode(" " + (field[1] == null ? "" : field[1])));
        cookieRow.appendChild(line);
      });
      cookiesEl.appendChild(cookieRow);
    });

    if (!cookies.length) {
      let empty = document.createElement("p");
      empty.className = "cwgt-cookie-empty";
      empty.textContent = labels.emptyText;
      cookiesEl.appendChild(empty);
    }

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

  // The overview arrives as one block of text. The first paragraph (or,
  // with no line breaks, the first two sentences) shows straight away; the
  // rest sits behind "Show more".
  function splitOverview(text) {
    let paragraphs = text.split(/\n\s*\n|\n/).map(function (p) {
      return p.trim();
    }).filter(Boolean);
    if (paragraphs.length > 1) {
      return { lead: [paragraphs[0]], more: paragraphs.slice(1) };
    }
    let sentences = text.match(/[^.!?]+(?:[.!?]+["')\]]*|$)\s*/g) || [text];
    let lead = sentences.slice(0, 2).join("").trim();
    let more = sentences.slice(2).join("").trim();
    return { lead: [lead], more: more ? [more] : [] };
  }

  function buildIntro(pref) {
    let intro = document.createElement("div");
    intro.className = "cwgt-popup__intro";
    let parts = splitOverview(pref.overview);

    function addParagraphs(parent, list) {
      list.forEach(function (text) {
        let p = document.createElement("p");
        p.textContent = text;
        parent.appendChild(p);
      });
    }

    addParagraphs(intro, parts.lead);
    if (!parts.more.length) return intro;

    let more = document.createElement("div");
    more.className = "cwgt-popup__intro-more";
    more.style.display = "none";
    addParagraphs(more, parts.more);
    intro.appendChild(more);

    let toggle = document.createElement("a");
    toggle.className = "cwgt-popup__intro-toggle";
    toggle.setAttribute("role", "button");
    toggle.tabIndex = 0;
    toggle.textContent = pref.showMoreLabel;
    function flip() {
      let isHidden = more.style.display === "none";
      more.style.display = isHidden ? "block" : "none";
      toggle.textContent = isHidden ? pref.showLessLabel : pref.showMoreLabel;
    }
    toggle.addEventListener("click", flip);
    toggle.addEventListener("keydown", function (e) {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        flip();
      }
    });
    intro.appendChild(toggle);
    return intro;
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

    let pref = config.content.preference;
    popup.setAttribute("aria-label", pref.title);

    popup.innerHTML =
      '<div class="cwgt-popup__header">' +
      "<h2></h2>" +
      '<button type="button" class="cwgt-popup__close" aria-label="Close">&times;</button>' +
      "</div>" +
      '<div class="cwgt-popup__body"></div>';
    popup.querySelector(".cwgt-popup__header h2").textContent = pref.title;

    let body = popup.querySelector(".cwgt-popup__body");
    body.appendChild(buildIntro(pref));
    config.categories.forEach(function (cat) {
      body.appendChild(buildCategoryRow(cat, currentConsent, config.content));
    });


    popup.appendChild(buildPreferenceFooter(popup, config, finishBanner));
    mountOverlay(overlay, popup);
  }

  // Shows the dialog and wires the ways to dismiss it: [X], a click on the
  // backdrop, and Escape. Dismissing never saves.
  function mountOverlay(overlay, popup) {
    overlay.appendChild(popup);
    document.body.appendChild(overlay);

    popup
      .querySelector(".cwgt-popup__close")
      .addEventListener("click", closePopup);

    overlay.addEventListener("click", function (e) {
      if (e.target === overlay) closePopup();
    });

    document.addEventListener("keydown", function escHandler(e) {
      if (!document.getElementById("cwgt-overlay")) {
        document.removeEventListener("keydown", escHandler);
      } else if (e.key === "Escape") {
        closePopup();
        document.removeEventListener("keydown", escHandler);
      }
    });
  }

  // Opted out = any optional category switched off in the saved consent.
  function isOptedOut(config) {
    let consent = getConsent();
    if (!consent) return false;
    return config.categories.some(function (cat) {
      return !cat.required && consent[cat.id] === false;
    });
  }

  // US State Laws: one "Do Not Sell" checkbox instead of per-category
  // toggles. Always the centred dialog, whatever preferenceCenter is.
  function openOptOut(config) {
    if (document.getElementById("cwgt-overlay")) return;
    let optOut = config.content.optOut;

    let overlay = document.createElement("div");
    overlay.id = "cwgt-overlay";
    overlay.className = "cwgt-overlay cwgt-overlay--center";

    let popup = document.createElement("div");
    popup.className = "cwgt-popup cwgt-popup--center cwgt-popup--optout";
    popup.setAttribute("role", "dialog");
    popup.setAttribute("aria-modal", "true");
    popup.setAttribute("aria-label", optOut.title);

    popup.innerHTML =
      '<div class="cwgt-popup__header">' +
      "<h2></h2>" +
      '<button type="button" class="cwgt-popup__close" aria-label="Close">&times;</button>' +
      "</div>" +
      '<div class="cwgt-popup__body">' +
      '<p class="cwgt-popup__intro cwgt-optout__desc"></p>' +
      '<label class="cwgt-optout__check"><input type="checkbox"><span></span></label>' +
      "</div>" +
      '<div class="cwgt-popup__footer">' +
      '<button type="button" class="cwgt-btn cwgt-btn--reject" data-action="cancel"></button>' +
      '<button type="button" class="cwgt-btn cwgt-btn--save" data-action="save"></button>' +
      "</div>";

    popup.querySelector("h2").textContent = optOut.title;
    let desc = popup.querySelector(".cwgt-optout__desc");
    desc.textContent = optOut.description;
    appendPolicyLink(desc, config.content.notice);

    let checkbox = popup.querySelector(".cwgt-optout__check input");
    checkbox.checked = isOptedOut(config);
    popup.querySelector(".cwgt-optout__check span").textContent = optOut.linkLabel;

    popup.querySelector('[data-action="cancel"]').textContent = optOut.cancelLabel;
    popup.querySelector('[data-action="save"]').textContent =
      config.content.preference.saveLabel;

    // Cancel: back to wherever it was opened from (the notice is still on
    // screen underneath, or the floating icon), without saving.
    popup.querySelector('[data-action="cancel"]').addEventListener("click", closePopup);

    // Ticked = opted out: only "necessary" stays on. Unticked: everything on.
    popup.querySelector('[data-action="save"]').addEventListener("click", function () {
      finishBanner(
        checkbox.checked ? necessaryOnlyConsent(config) : allowAllConsent(config)
      );
    });

    mountOverlay(overlay, popup);
  }

  function getOrCreateFloatingIcon(revisit) {
    let icon = document.getElementById("cwgt-floating-icon");
    if (icon) return icon;

    icon = document.createElement("button");
    icon.type = "button";
    icon.id = "cwgt-floating-icon";
    icon.className = "cwgt-floating-icon cwgt-floating-icon--" + revisit.position;
    icon.setAttribute("aria-label", revisit.hoverText);
    icon.title = revisit.hoverText;
    icon.style.display = "none";
    // An SVG, not the 🍪 emoji, so the "Icon" colour from the dashboard applies.
    icon.innerHTML =
      '<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" fill="currentColor">' +
      '<path d="M12 2a10 10 0 1 0 10 10 4 4 0 0 1-5-5 4 4 0 0 1-5-5Zm-3.5 7a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3Zm6 6a1.5 1.5 0 1 1 0 3 1.5 1.5 0 0 1 0-3Zm-7 1a1 1 0 1 1 0 2 1 1 0 0 1 0-2Z"/></svg>';
    document.body.appendChild(icon);
    return icon;
  }

  // Only shows the icon if setupFloatingIcon created it (revisit enabled).
  function updateFloatingIcon() {
    let icon = document.getElementById("cwgt-floating-icon");
    if (!icon) return;
    icon.style.display = getConsent() ? "flex" : "none";
  }

  function setupFloatingIcon(config) {
    if (!config.content.revisit.enabled) return;
    let icon = getOrCreateFloatingIcon(config.content.revisit);
    icon.addEventListener("click", function () {
      if (config.mode === "us") openOptOut(config);
      else openPopup(config);
    });
  }

  function init() {
    loadStylesheet();
    loadConfig().then(function (config) {
      general = config.general;

      // Show banner off, or visitor outside the geo-target: no banner, no icon.
      if (!general.showBanner || !isInGeoTarget(general)) return;

      config.mode = consentMode(general);
      applyColors(config.colors);

      // Opens the opt-out dialog (US) or the preference centre (GDPR),
      // whether or not the visitor has chosen yet. Used by the dashboard's
      // "Do Not Sell" footer snippet: onclick='revisitCkyConsent()', and by
      // any element with a data-cky-revisit attribute.
      function revisit() {
        if (config.mode === "us") openOptOut(config);
        else openPopup(config);
      }
      window.revisitCkyConsent = revisit;
      document.addEventListener("click", function (e) {
        let link = e.target.closest && e.target.closest("[data-cky-revisit]");
        if (!link) return;
        e.preventDefault();
        revisit();
      });

      if (!getConsent()) {
        showBanner(config);
      }
      setupFloatingIcon(config);
      updateFloatingIcon();
    });
  }

  document.addEventListener("DOMContentLoaded", init);
})();
