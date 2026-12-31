// Generic runtime i18n for the static Litecode site.
// Locale dictionaries live in site/locales.js (window.LitecodeLocaleConfig).
// English is the source language: message keys are the English source strings,
// so adding a locale only requires adding a dictionary entry and a label.
(function () {
  const config = window.LitecodeLocaleConfig || { default: 'en', locales: {} };
  const locales = config.locales || {};
  const defaultLocale = config.default || 'en';
  const STORAGE_KEY = 'litecode.site.locale';
  const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'CODE', 'PRE', 'TEXTAREA']);
  const ATTRS = ['title', 'aria-label', 'alt', 'placeholder', 'content'];
  const originalTitle = document.title;

  let current = defaultLocale;
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved && locales[saved]) current = saved;
  } catch {
    /* storage may be unavailable */
  }

  function normalize(value) {
    return value.trim().replace(/\s+/g, ' ');
  }

  function dictionary() {
    return (locales[current] && locales[current].messages) || {};
  }

  function t(key) {
    const dict = dictionary();
    return dict[key] !== undefined ? dict[key] : key;
  }

  function translateTextNode(node) {
    if (node.__litecodeI18nSource === undefined) node.__litecodeI18nSource = node.nodeValue;
    const source = node.__litecodeI18nSource;
    const key = normalize(source);
    if (!key) return;
    const translated = dictionary()[key];
    if (translated === undefined) {
      node.nodeValue = source;
      return;
    }
    const leading = source.match(/^\s*/)[0];
    const trailing = source.match(/\s*$/)[0];
    node.nodeValue = leading + translated + trailing;
  }

  function applyText() {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (!node.nodeValue || !node.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
        let el = node.parentElement;
        while (el) {
          if (SKIP_TAGS.has(el.tagName) || el.hasAttribute('data-i18n-skip')) return NodeFilter.FILTER_REJECT;
          el = el.parentElement;
        }
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    nodes.forEach(translateTextNode);
  }

  function applyAttributes() {
    const dict = dictionary();
    document.querySelectorAll('[title],[aria-label],[alt],[placeholder],meta[content]').forEach((el) => {
      if (el.hasAttribute('data-i18n-skip')) return;
      if (!el.__litecodeI18nAttrs) el.__litecodeI18nAttrs = {};
      for (const attr of ATTRS) {
        if (!el.hasAttribute(attr)) continue;
        if (el.__litecodeI18nAttrs[attr] === undefined) el.__litecodeI18nAttrs[attr] = el.getAttribute(attr);
        const source = el.__litecodeI18nAttrs[attr];
        const translated = dict[source] !== undefined ? dict[source] : dict[normalize(source)];
        el.setAttribute(attr, translated !== undefined ? translated : source);
      }
    });
  }

  function applyLocale() {
    applyText();
    applyAttributes();
    const dict = dictionary();
    document.title = dict[originalTitle] || originalTitle;
    document.documentElement.lang = (locales[current] && locales[current].htmlLang) || current;
    const select = document.getElementById('locale-switch');
    if (select) select.value = current;
  }

  function setLocale(locale) {
    if (!locales[locale]) return;
    current = locale;
    try {
      localStorage.setItem(STORAGE_KEY, locale);
    } catch {
      /* storage may be unavailable */
    }
    applyLocale();
  }

  function buildSwitcher() {
    const actions = document.querySelector('.nav-actions');
    if (!actions || document.getElementById('locale-switch')) return;
    const select = document.createElement('select');
    select.id = 'locale-switch';
    select.className = 'locale-switch';
    select.setAttribute('data-i18n-skip', '');
    select.setAttribute('aria-label', 'Language');
    for (const [id, meta] of Object.entries(locales)) {
      const option = document.createElement('option');
      option.value = id;
      option.textContent = (meta && meta.label) || id;
      select.appendChild(option);
    }
    select.value = current;
    select.addEventListener('change', () => setLocale(select.value));
    const download = actions.querySelector('a.btn');
    if (download) actions.insertBefore(select, download);
    else actions.appendChild(select);
  }

  window.LitecodeI18n = {
    setLocale,
    getLocale: () => current,
    t,
    apply: applyLocale,
    locales: Object.keys(locales),
  };

  function init() {
    buildSwitcher();
    applyLocale();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
