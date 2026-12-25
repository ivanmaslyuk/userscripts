// ==UserScript==
// @name         Курсы валют при наведении
// @namespace    urn:currency-hover:exchangerate-api
// @version      1.1.1
// @description  Пересчитывает цены при наведении и сохраняет курсы в Tampermonkey.
// @updateURL    https://raw.githubusercontent.com/ivanmaslyuk/userscripts/main/currency-hover.user.js
// @downloadURL  https://raw.githubusercontent.com/ivanmaslyuk/userscripts/main/currency-hover.user.js
// @match        http://*/*
// @match        https://*/*
// @run-at       document-idle
// @sandbox      DOM
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_addValueChangeListener
// @grant        GM_registerMenuCommand
// @grant        GM_xmlhttpRequest
// @connect      v6.exchangerate-api.com
// ==/UserScript==

(() => {
    'use strict';

    const DEFAULTS = { main: 'GEL', extra: ['EUR', 'RUB', 'USD'] };

    const DAY = 24 * 60 * 60 * 1000;
    const REQUEST_TIMEOUT = 15_000;
    const CLAIM_DELAY = 200;
    const SETTINGS_KEY = 'currency-hover-settings';
    const API_KEY_STORAGE_KEY = 'currency-hover-api-key';
    const CACHE_KEY = 'currency-hover-rates';
    const LOCALE = 'ru-RU';

    // Начальный список из документации ExchangeRate-API.
    // После загрузки можно распознавать и новые коды из conversion_rates.
    const DOCUMENTED_CODES = `
        AED AFN ALL AMD ANG AOA ARS AUD AWG AZN BAM BBD BDT BGN BHD BIF BMD BND
        BOB BRL BSD BTN BWP BYN BZD CAD CDF CHF CLF CLP CNH CNY COP CRC CUP CVE
        CZK DJF DKK DOP DZD EGP ERN ETB EUR FJD FKP FOK GBP GEL GGP GHS GIP GMD
        GNF GTQ GYD HKD HNL HRK HTG HUF IDR ILS IMP INR IQD ISK JEP JMD JOD
        JPY KES KGS KHR KID KMF KRW KWD KYD KZT LAK LBP LKR LRD LSL LYD MAD MDL
        MGA MKD MMK MNT MOP MRU MUR MVR MWK MXN MYR MZN NAD NGN NIO NOK NPR NZD
        OMR PAB PEN PGK PHP PKR PLN PYG QAR RON RSD RUB RWF SAR SBD SCR SDG SEK
        SGD SHP SLE SOS SRD SSP STN SYP SZL THB TJS TMT TND TOP TRY TTD TVD TWD
        TZS UAH UGX USD UYU UZS VES VND VUV WST XAF XCD XDR XOF XPF YER ZAR ZMW ZWL
    `.trim().split(/\s+/u);

    const ALIASES = {
        USD: ['US$', 'USD$', 'U.S.$'],
        CAD: ['CA$', 'C$', 'Can$', 'CAD$'],
        AUD: ['AU$', 'A$', 'AUD$'],
        NZD: ['NZ$', 'NZD$'],
        HKD: ['HK$', 'HKD$'],
        SGD: ['SG$', 'S$', 'SGD$'],
        TWD: ['NT$', 'TWD$'],
        MXN: ['MX$', 'Mex$', 'MXN$'],
        ARS: ['AR$', 'ARS$'],
        BRL: ['R$', 'BRL$'],
        CLP: ['CLP$'],
        COP: ['COL$', 'COP$'],
        UYU: ['$U', 'UYU$'],
        DOP: ['RD$'],
        BMD: ['BD$'],
        BBD: ['Bds$'],
        BSD: ['B$'],
        BZD: ['BZ$'],
        FJD: ['FJ$'],
        GYD: ['G$'],
        JMD: ['J$'],
        KYD: ['CI$'],
        NAD: ['N$'],
        TTD: ['TT$'],
        XCD: ['EC$'],
        EUR: ['€', 'евро'],
        GBP: ['GB£', 'UK£'],
        RUB: ['₽', 'руб.', 'руб', 'рубль', 'рубля', 'рублей'],
        BYN: ['бел. руб.', 'бел. руб'],
        GEL: ['₾', 'лари', 'ლარი'],
        UAH: ['₴', 'грн.', 'грн', 'гривень'],
        KZT: ['₸', 'тг.', 'тг', 'тенге'],
        AMD: ['֏', 'դր.', 'դրամ', 'драм'],
        AZN: ['₼', 'манат'],
        INR: ['₹', 'INR₹'],
        JPY: ['JP¥', 'JPY¥', '円'],
        CNY: ['CN¥', 'RMB', '人民币', '元'],
        KRW: ['₩', '원'],
        TRY: ['₺', 'TL'],
        PLN: ['zł'],
        CZK: ['Kč'],
        HUF: ['Ft'],
        RON: ['lei'],
        ISK: ['ISK kr'],
        NOK: ['NOK kr'],
        SEK: ['SEK kr'],
        DKK: ['DKK kr'],
        CHF: ['Fr.', 'CHF Fr.'],
        ILS: ['₪', 'ש״ח'],
        EGP: ['E£', 'LE', 'ج.م'],
        LBP: ['L£', 'ل.ل'],
        SYP: ['S£', 'ل.س'],
        AED: ['د.إ'],
        SAR: ['ر.س', '⃁'],
        QAR: ['ر.ق'],
        BHD: ['ب.د'],
        KWD: ['د.ك'],
        JOD: ['د.أ'],
        OMR: ['ر.ع.'],
        AFN: ['؋'],
        THB: ['฿', 'บาท'],
        IDR: ['Rp'],
        MYR: ['RM'],
        PHP: ['₱'],
        VND: ['₫', 'đ', 'đồng'],
        BDT: ['৳'],
        NPR: ['रू'],
        NGN: ['₦'],
        GHS: ['₵', 'GH₵'],
        CRC: ['₡'],
        PYG: ['₲'],
        KHR: ['៛'],
        LAK: ['₭'],
        MNT: ['₮'],
        PEN: ['S/'],
        ZAR: ['R'],
    };

    // Явный код рядом с символом имеет приоритет. Для общих символов
    // дополнительно учитываются метаданные страницы, регион и язык.
    const AMBIGUOUS = {
        '$': {
            fallback: 'USD',
            regions: { US: 'USD', CA: 'CAD', AU: 'AUD', NZ: 'NZD', MX: 'MXN',
                AR: 'ARS', CL: 'CLP', CO: 'COP', UY: 'UYU', HK: 'HKD', SG: 'SGD',
                TW: 'TWD', FJ: 'FJD', JM: 'JMD', BZ: 'BZD', BB: 'BBD', BS: 'BSD',
                BM: 'BMD', KY: 'KYD', NA: 'NAD', EC: 'USD', SV: 'USD' },
        },
        '¥': { fallback: 'JPY', regions: { JP: 'JPY', CN: 'CNY' },
            languages: { ja: 'JPY', zh: 'CNY' } },
        '£': { fallback: 'GBP', regions: { GB: 'GBP', EG: 'EGP', FK: 'FKP',
            GI: 'GIP', GG: 'GGP', JE: 'JEP', IM: 'IMP', LB: 'LBP', SY: 'SYP' } },
        KR: { fallback: 'SEK', regions: { DK: 'DKK', NO: 'NOK', SE: 'SEK',
            IS: 'ISK', FO: 'FOK' }, languages: { da: 'DKK', nb: 'NOK',
            nn: 'NOK', no: 'NOK', sv: 'SEK', is: 'ISK', fo: 'FOK' } },
        RS: { fallback: 'INR', regions: { IN: 'INR', PK: 'PKR', LK: 'LKR',
            NP: 'NPR', MU: 'MUR', SC: 'SCR' } },
        '﷼': { fallback: 'SAR', regions: { SA: 'SAR', IR: 'IRR', QA: 'QAR', OM: 'OMR', YE: 'YER' } },
    };

    const SAFE_LOWER_CASE_CODES = 'usd eur rub gel gbp jpy cny cad aud nzd chf uah kzt amd byn pln czk hkd sgd inr'.split(' ');
    const aliases = new Map();
    const spellings = new Set();
    for (const [code, tokens] of Object.entries(ALIASES)) {
        for (const token of tokens) {
            aliases.set(token.toUpperCase(), code);
            spellings.add(token);
            spellings.add(token.toUpperCase());
            if (token.length > 1) spellings.add(token.toLowerCase());
        }
    }
    for (const token of Object.keys(AMBIGUOUS)) {
        spellings.add(token);
        spellings.add(token.toLowerCase());
    }
    spellings.add('kr.');
    spellings.add('Rs.');
    spellings.add('rs.');
    spellings.add('RS.');

    const DIGIT = '[0-9٠-٩۰-۹]';
    const HSPACE = '[ \t\u00a0\u202f\u2009\u2007]';
    const GROUP_SPACE = "[ \u00a0\u202f\u2009\u2007'’٬]";
    const FRACTION = `[.,٫]${DIGIT}{1,8}`;
    const AMOUNT = [
        `${DIGIT}{1,2}(?:,${DIGIT}{2})+,${DIGIT}{3}(?:[.٫]${DIGIT}{1,8})?`,
        `${DIGIT}{1,3}(?:,${DIGIT}{3})+(?:[.٫]${DIGIT}{1,8})?`,
        `${DIGIT}{1,3}(?:\\.${DIGIT}{3})+(?:[,٫]${DIGIT}{1,8})?`,
        `${DIGIT}{1,3}(?:${GROUP_SPACE}${DIGIT}{3})+(?:${FRACTION})?`,
        `${DIGIT}+(?:${FRACTION})?`,
        FRACTION,
    ].join('|');
    const amountPattern = new RegExp(`(?<!${DIGIT})(?:${AMOUNT})(?!${DIGIT})`, 'gu');
    const nextAmount = new RegExp(`^${HSPACE}*[-−+]?${HSPACE}*(?:${DIGIT}|[.,٫]${DIGIT})`, 'u');
    const endSign = new RegExp(`([-−+])${HSPACE}*$`, 'u');
    const startSign = new RegExp(`^${HSPACE}*([-−+])`, 'u');

    let cache = GM_getValue(CACHE_KEY, {});
    let settings = GM_getValue(SETTINGS_KEY, DEFAULTS);
    let codes, prefixPattern, suffixPattern;
    let pendingRequest;
    const formatters = new Map();
    let activePrice, scheduledPointer, pointerFrame;
    let popup, panel;

    updateCodes(cache);
    GM_addValueChangeListener(CACHE_KEY, (_key, _oldValue, value) => {
        cache = value || {};
        updateCodes(cache);
        if (activePrice) renderActivePrice();
    });
    GM_addValueChangeListener(SETTINGS_KEY, (_key, _oldValue, value) => {
        settings = value || DEFAULTS;
        if (activePrice) renderActivePrice();
    });
    if (window === window.top) {
        GM_registerMenuCommand('Валюты для пересчёта…', configureCurrencies);
        GM_registerMenuCommand('Ключ ExchangeRate-API…', configureApiKey);
    }

    document.addEventListener('pointermove', trackPointer, { capture: true, passive: true });
    document.addEventListener('pointerout', (event) => {
        if (!event.relatedTarget) clearHover();
    }, { capture: true, passive: true });
    window.addEventListener('blur', clearHover);
    window.addEventListener('resize', clearHover, { passive: true });
    window.addEventListener('scroll', clearHover, { capture: true, passive: true });
    document.addEventListener('visibilitychange', () => {
        if (document.hidden) clearHover();
    });

    function updateCodes(record) {
        const available = [...new Set([...DOCUMENTED_CODES, ...Object.keys(record.rates || {})])]
            .filter((code) => /^[A-Z]{3}$/u.test(code)).sort();
        if (codes && available.join(' ') === [...codes].join(' ')) return;
        codes = new Set(available);

        const tokens = [...new Set([...available, ...SAFE_LOWER_CASE_CODES, ...spellings])]
            .sort((a, b) => b.length - a.length)
            .map((token) => token.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&').replace(/ /gu, `${HSPACE}+`))
            .join('|');
        prefixPattern = new RegExp(`(?<![\\p{L}\\p{M}])(${tokens})${HSPACE}*$`, 'u');
        suffixPattern = new RegExp(`^${HSPACE}*(${tokens})(?![\\p{L}\\p{M}])`, 'u');
    }

    function configureApiKey() {
        const token = window.prompt('Введите API-ключ ExchangeRate-API. Он сохранится в Tampermonkey.')?.trim();
        if (token) GM_setValue(API_KEY_STORAGE_KEY, token);
    }

    function configureCurrencies() {
        const current = GM_getValue(SETTINGS_KEY, DEFAULTS);
        const primary = window.prompt('Главная валюта (код, например GEL)', current.main);
        if (primary === null) return;
        const main = primary.trim().toUpperCase();
        if (!codes.has(main)) {
            window.alert(`Валюта «${main}» отсутствует в списке ExchangeRate-API.`);
            return;
        }
        const secondary = window.prompt(
            'Дополнительные валюты через запятую. Пустой список допустим.',
            current.extra.join(', '),
        );
        if (secondary === null) return;
        const extra = [...new Set(secondary.toUpperCase().split(/[,;\s]+/u).filter(Boolean))]
            .filter((code) => code !== main);
        const unsupported = extra.filter((code) => !codes.has(code));
        if (unsupported.length) {
            window.alert(`Неизвестные коды валют: ${unsupported.join(', ')}.`);
            return;
        }
        settings = { main, extra };
        GM_setValue(SETTINGS_KEY, settings);
    }

    function getRate(code, record = cache) {
        const rate = record.rates?.[code];
        return Number.isFinite(rate) && rate > 0 ? rate : undefined;
    }

    function nextRequestAt(record) {
        return Math.max(record.attemptedAt ? record.attemptedAt + DAY : 0, record.nextUpdateAt || 0);
    }

    function saveCache(record) {
        cache = record;
        updateCodes(record);
        GM_setValue(CACHE_KEY, record);
    }

    function refreshRates() {
        if (pendingRequest || Date.now() < nextRequestAt(cache)) return;
        const token = GM_getValue(API_KEY_STORAGE_KEY, '');
        if (!token) return;

        pendingRequest = reserveAndFetchRates(token).finally(() => {
            pendingRequest = undefined;
            if (activePrice) renderActivePrice();
        });
    }

    async function reserveAndFetchRates(token) {
        // Хранилище GM общее для сайтов и вкладок. Сначала резервируем запрос,
        // затем даём другим вкладкам получить запись и перепроверяем владельца.
        const shared = GM_getValue(CACHE_KEY, {});
        if (Date.now() < nextRequestAt(shared)) {
            cache = shared;
            updateCodes(cache);
            return;
        }

        const base = GM_getValue(SETTINGS_KEY, DEFAULTS).main;
        const owner = `${Date.now()}:${Math.random().toString(36).slice(2)}`;
        saveCache({ ...shared, owner, attemptedAt: Date.now(), error: '' });

        await new Promise((resolve) => window.setTimeout(resolve, CLAIM_DELAY));
        const reservation = GM_getValue(CACHE_KEY, {});
        if (reservation.owner !== owner) return;
        saveCache({ ...reservation, attemptedAt: Date.now() });

        try {
            const data = await requestRates(token, base);
            const rates = Object.fromEntries(Object.entries(data.conversion_rates || {})
                .filter(([code, rate]) => /^[A-Z]{3}$/u.test(code) && Number.isFinite(rate) && rate > 0));
            if (data.base_code !== base || rates[base] !== 1 || Object.keys(rates).length < 2) {
                throw new Error('API вернул неполную таблицу курсов.');
            }
            const current = GM_getValue(CACHE_KEY, {});
            if (current.owner !== owner) return;
            saveCache({
                attemptedAt: current.attemptedAt,
                rates,
                nextUpdateAt: Number(data.time_next_update_unix) * 1000 || 0,
            });
        } catch (error) {
            const current = GM_getValue(CACHE_KEY, {});
            if (current.owner !== owner) return;
            saveCache({ ...current, owner: null, error: error.message });
        }
    }

    function requestRates(token, base) {
        return new Promise((resolve, reject) => {
            const errors = {
                'invalid-key': 'ExchangeRate-API отклонил ключ.',
                'inactive-account': 'Аккаунт ExchangeRate-API не активирован.',
                'quota-reached': 'Лимит запросов ExchangeRate-API исчерпан.',
                'unsupported-code': 'Главная валюта недоступна в ExchangeRate-API.',
            };
            GM_xmlhttpRequest({
                method: 'GET',
                url: `https://v6.exchangerate-api.com/v6/${encodeURIComponent(token)}/latest/${base}`,
                anonymous: true,
                timeout: REQUEST_TIMEOUT,
                responseType: 'json',
                onload(response) {
                    const data = response.response;
                    if (data?.result === 'success' && response.status === 200) {
                        resolve(data);
                        return;
                    }
                    const type = data?.['error-type'];
                    reject(new Error(Object.hasOwn(errors, type) ? errors[type] :
                        `Таблица курсов недоступна (HTTP ${response.status}).`));
                },
                onerror: () => reject(new Error('Не удалось подключиться к ExchangeRate-API.')),
                ontimeout: () => reject(new Error('ExchangeRate-API не ответил вовремя.')),
                onabort: () => reject(new Error('Запрос курсов прерван.')),
            });
        });
    }

    function normalizeText(text) {
        // Замены сохраняют длину строки для координат DOM Range.
        return text.replace(/[０-９＄￥．，−\u200e\u200f\u061c]/gu, (character) => {
            const code = character.charCodeAt(0);
            if (character === '￥') return '¥';
            if (character === '−') return '-';
            return code >= 0xff00 ? String.fromCharCode(code - 0xfee0) : ' ';
        });
    }

    function resolveMarker(raw, context, side) {
        const key = raw.trim().replace(/\s+/gu, ' ').toUpperCase();
        if (codes.has(key)) return { code: key, strength: 3 };
        const alias = aliases.get(key);
        if (alias) {
            // «R» — распространённый формат ранда перед суммой.
            if (key === 'R' && side === 'after') return null;
            return { code: alias, strength: 2 };
        }
        const guess = AMBIGUOUS[key.replace(/\.$/u, '')];
        if (!guess) return null;
        const compatible = new Set([guess.fallback, ...Object.values(guess.regions)]);
        const preferred = compatible.has(context.currency) ? context.currency :
            guess.regions[context.region] || guess.languages?.[context.language] || guess.fallback;
        return codes.has(preferred) ? { code: preferred, strength: 1 } : null;
    }

    function parseAmount(raw, code, locale) {
        let value = raw.replace(/[٠-٩۰-۹]/gu, (digit) => String(digit.charCodeAt(0) & 0x0f));
        const explicitDecimal = value.includes('٫');
        value = value.replace(/[ \u00a0\u202f\u2009\u2007'’٬]/gu, '').replace('٫', '.');

        const dot = value.lastIndexOf('.');
        const comma = value.lastIndexOf(',');
        const last = Math.max(dot, comma);
        if (last < 0) return Number(value);
        const separator = value[last];
        if (dot >= 0 && comma >= 0) {
            return Number(value.slice(0, last).replace(/[.,]/gu, '') + '.' + value.slice(last + 1));
        }
        if (value.indexOf(separator) !== last) return Number(value.replace(/[.,]/gu, ''));
        const fractionDigits = value.length - last - 1;
        if (!explicitDecimal && last >= 1 && last <= 3 && fractionDigits === 3) {
            const currencyDigits = formatterFor(code).resolvedOptions().maximumFractionDigits;
            const localeDecimal = locale
                ? new Intl.NumberFormat(locale).formatToParts(1.1).find((part) => part.type === 'decimal')?.value
                : undefined;
            if (currencyDigits < 3 || (localeDecimal && separator !== localeDecimal)) {
                return Number(value.replace(separator, ''));
            }
        }
        return Number(value.replace(separator, '.'));
    }

    function pageContext(element) {
        const declared = element.closest('[lang]')?.getAttribute('lang') || document.documentElement.lang;
        let locale;
        try {
            if (declared) locale = new Intl.Locale(declared.replace(/_/gu, '-'));
        } catch { /* Некоторые сайты указывают нестандартный lang. */ }
        const tld = location.hostname.split('.').at(-1).toUpperCase();
        const region = locale?.region || (tld === 'UK' ? 'GB' : tld);
        const localCurrency = element.closest('[data-currency]')?.getAttribute('data-currency');
        const pageCurrency = document.querySelector(
            'meta[property="product:price:currency"], meta[property="og:price:currency"], meta[itemprop="priceCurrency"]',
        )?.content;
        return {
            currency: (localCurrency || pageCurrency || '').trim().toUpperCase(),
            locale: locale?.toString(),
            region,
            language: locale?.language,
        };
    }

    function findPrices(text, context) {
        const normalized = normalizeText(text);
        const prices = [];
        let previousEnd = -1;
        for (const match of normalized.matchAll(amountPattern)) {
            const start = match.index;
            const end = start + match[0].length;
            const left = normalized.slice(0, start);
            const right = normalized.slice(end);
            const sign = endSign.exec(left);
            const beforeSign = sign ? left.slice(0, sign.index) : left;
            const prefix = prefixPattern.exec(beforeSign);
            const suffix = suffixPattern.exec(right);
            let before = prefix && resolveMarker(prefix[1], context, 'before');
            let after = suffix && resolveMarker(suffix[1], context, 'after');
            let prefixStart = prefix?.index;
            let suffixLength = suffix?.[0].length;

            if (before && before.strength < 3) {
                const leading = prefixPattern.exec(beforeSign.slice(0, prefixStart));
                const explicit = leading && resolveMarker(leading[1], context, 'before');
                if (explicit?.strength === 3 && (previousEnd < 0 ||
                    !/^\s*$/u.test(normalized.slice(previousEnd, leading.index)))) {
                    before = explicit;
                    prefixStart = leading.index;
                }
            }
            if (after && after.strength < 3) {
                const trailing = suffixPattern.exec(right.slice(suffixLength));
                const explicit = trailing && resolveMarker(trailing[1], context, 'after');
                if (explicit?.strength === 3 && !nextAmount.test(right.slice(suffixLength + trailing[0].length))) {
                    after = explicit;
                    suffixLength += trailing[0].length;
                }
            }
            if (before && after && nextAmount.test(right.slice(suffixLength))) after = null;
            if (before && after && before.code !== after.code && previousEnd >= 0 &&
                /^\s*$/u.test(normalized.slice(previousEnd, prefixStart)) &&
                prefixStart >= previousEnd && before.strength === after.strength) before = null;
            previousEnd = end;

            const marker = after && (!before || after.strength > before.strength) ? after : before;
            if (!marker || (!before && /[\p{L}\p{M}]/u.test(left.at(-1) || ''))) continue;
            if (!after && /[\p{L}\p{M}]/u.test(right[0] || '')) continue;

            // Поддержка двух обозначений в одной цене, например «$9.99 CAD».
            let priceStart = before ? prefixStart : start;
            let priceEnd = after ? end + suffixLength : end;
            if (before && after && before.code !== after.code && before.strength === after.strength) {
                priceEnd = end;
            }
            const leadingSign = before ? endSign.exec(normalized.slice(0, priceStart)) : sign;
            const trailingSign = after && !before ? startSign.exec(normalized.slice(priceEnd)) : null;
            const negativeSign = sign || leadingSign;
            let negative = false;
            if (negativeSign && ((before && sign) ||
                !/[\p{L}\p{N}]/u.test(normalized[negativeSign.index - 1] || ''))) {
                priceStart = Math.min(priceStart, negativeSign.index);
                negative = negativeSign[1] !== '+';
            } else if (trailingSign && !nextAmount.test(normalized.slice(priceEnd))) {
                priceEnd += trailingSign[0].length;
                negative = trailingSign[1] !== '+';
            }

            const amount = parseAmount(match[0], marker.code, context.locale) * (negative ? -1 : 1);
            if (Number.isFinite(amount)) prices.push({ start: priceStart, end: priceEnd, amount, code: marker.code });
        }
        return prices;
    }

    const MAX_SCOPES = 5;
    const MAX_TEXT = 600;
    const MAX_NODES = 90;
    const EXCLUDED = 'script, style, noscript, template, input, textarea, select, option, svg, canvas';
    const BLOCK_DISPLAY = /^(block|flex|grid|table|list-item|flow-root)/u;
    const IS_WOLT = /(?:^|\.)wolt\.com$/u.test(window.location.hostname);
    const WOLT_CARD = '[data-test-id="horizontal-item-card"]';
    const WOLT_PRICES = [
        '[data-test-id="horizontal-item-card-price"]',
        '[data-test-id="horizontal-item-card-discounted-price"]',
        '[data-test-id="horizontal-item-card-original-price"]',
    ].join(', ');

    function collectText(root) {
        const fragments = [];
        let text = '';
        let visited = 0;

        function visit(node, parentIsFlex = false) {
            if (++visited > MAX_NODES || text.length > MAX_TEXT) return;
            if (node.nodeType === Node.TEXT_NODE) {
                if (!node.data) return;
                if (/\d$/u.test(text) && /^\d{2}$/u.test(node.data) && node.parentElement?.matches('sup')) {
                    text += '.';
                }
                fragments.push({ node, value: node.data, start: text.length });
                text += node.data;
                return;
            }
            if (node.nodeType !== Node.ELEMENT_NODE || node.matches(EXCLUDED)) return;
            if (node.localName === 'br') {
                text += '\n';
                return;
            }
            const style = getComputedStyle(node);
            if (style.display === 'none' || style.visibility !== 'visible' || style.opacity === '0' ||
                (style.position === 'absolute' && style.clip !== 'auto')) return;
            const boundary = node !== root && !parentIsFlex && BLOCK_DISPLAY.test(style.display);
            if (boundary) text += '\n';
            for (let child = node.firstChild; child; child = child.nextSibling) {
                visit(child, style.display.endsWith('flex'));
                if (visited > MAX_NODES || text.length > MAX_TEXT) break;
            }
            if (boundary) text += '\n';
        }

        visit(root);
        return visited <= MAX_NODES && text.length <= MAX_TEXT ? { text, fragments } : null;
    }

    function containsPoint(rect, x, y) {
        return rect.width > 0 && rect.height > 0 &&
            x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
    }

    function priceHitboxes(price, fragments) {
        const range = document.createRange();
        const rects = [];
        const nodes = [];
        for (const fragment of fragments) {
            const start = Math.max(0, price.start - fragment.start);
            const end = Math.min(fragment.value.length, price.end - fragment.start);
            if (start >= end) continue;
            range.setStart(fragment.node, (fragment.nodeOffset || 0) + start);
            range.setEnd(fragment.node, (fragment.nodeOffset || 0) + end);
            rects.push(...range.getClientRects());
            nodes.push({ node: fragment.node, value: fragment.node.data });
        }
        return { rects, nodes };
    }

    function woltPriceAtPointer(card, x, y) {
        // Кнопка поверх карточки получает pointermove вместо видимой цены.
        for (const element of card.querySelectorAll(WOLT_PRICES)) {
            if (!containsPoint(element.getBoundingClientRect(), x, y)) continue;
            const content = collectText(element);
            if (!content) continue;
            for (const price of findPrices(content.text, pageContext(element))) {
                const box = priceHitboxes(price, content.fragments);
                if (box.rects.some((rect) => containsPoint(rect, x, y))) {
                    return { ...price, ...box, x, y };
                }
            }
        }
        return null;
    }

    function amazonPriceAtPointer(element, context, x, y) {
        const container = element.closest('.a-price');
        if (!container) return null;

        const findPart = (selector) => [...container.querySelectorAll(selector)]
            .find((part) => part.closest('.a-price') === container);
        const whole = findPart('.a-price-whole');
        const fraction = findPart('.a-price-fraction');
        if (!whole || !fraction) return null;

        const symbol = findPart('.a-price-symbol');
        const parts = [symbol, whole, fraction].filter(Boolean);
        const rects = [];
        for (const part of parts) {
            const visible = collectText(part);
            if (visible) {
                rects.push(...priceHitboxes({ start: 0, end: visible.text.length }, visible.fragments).rects);
            }
        }
        if (!rects.some((rect) => containsPoint(rect, x, y))) return null;

        // В a-offscreen цена уже записана с десятичным разделителем.
        const accessible = findPart('.a-offscreen');
        const accessiblePrices = accessible ? findPrices(accessible.textContent.trim(), context) : [];
        let [price] = accessiblePrices;
        if (accessiblePrices.length !== 1) {
            if (!symbol) return null;
            const integer = normalizeText(whole.textContent).replace(/[.,٫٬\s'’]/gu, '');
            const decimals = normalizeText(fraction.textContent).trim();
            if (!new RegExp(`^[-+]?${DIGIT}+$`, 'u').test(integer) ||
                !new RegExp(`^${DIGIT}{1,8}$`, 'u').test(decimals)) return null;
            [price] = findPrices(`${symbol.textContent.trim()} ${integer}٫${decimals}`, context);
        }
        if (!price) return null;

        const nodes = [...parts, accessible].filter(Boolean).map((node) => ({ node, value: node.textContent }));
        return { ...price, rects, nodes, x, y };
    }

    function priceAtPointer({ path, x, y }) {
        const element = path.find((item) => item instanceof Element);
        if (!element || element.isContentEditable || element.closest(EXCLUDED)) return null;

        const woltCard = IS_WOLT && element.closest(WOLT_CARD);
        if (woltCard) return woltPriceAtPointer(woltCard, x, y);

        const context = pageContext(element);
        const amazonPrice = amazonPriceAtPointer(element, context, x, y);
        if (amazonPrice) return amazonPrice;

        const shadowRoots = path.filter((item) => item instanceof ShadowRoot);
        const caret = document.caretPositionFromPoint?.(x, y, { shadowRoots });
        const fallbackCaret = caret ? null : document.caretRangeFromPoint?.(x, y);
        const caretNode = caret?.offsetNode || fallbackCaret?.startContainer;
        const parent = caretNode?.parentElement;
        let scope = parent && (parent === element || element.contains(parent) || parent.contains(element))
            && caretNode.nodeType === Node.TEXT_NODE ? (parent.contains(element) ? element : parent) : element;
        let best = null;
        for (let level = 0; scope && level < MAX_SCOPES; level++, scope = scope.parentElement) {
            if (scope === document.body || scope === document.documentElement) break;
            const content = collectText(scope);
            if (!content) break;
            for (const price of findPrices(content.text, context)) {
                const length = price.end - price.start;
                if (best && length <= best.length) continue;
                const box = priceHitboxes(price, content.fragments);
                if (box.rects.some((rect) => containsPoint(rect, x, y))) {
                    best = { ...price, ...box, length, x, y };
                }
            }
        }
        if (!best && caretNode?.nodeType === Node.TEXT_NODE && element.contains(caretNode)) {
            const offset = caret?.offset ?? fallbackCaret.startOffset;
            const nodeOffset = Math.max(0, offset - 150);
            const value = caretNode.data.slice(nodeOffset, offset + 150);
            for (const price of findPrices(value, context)) {
                const box = priceHitboxes(price, [{ node: caretNode, nodeOffset, value, start: 0 }]);
                if (box.rects.some((rect) => containsPoint(rect, x, y))) {
                    return { ...price, ...box, x, y };
                }
            }
        }
        return best;
    }

    function clearHover() {
        if (pointerFrame) cancelAnimationFrame(pointerFrame);
        pointerFrame = undefined;
        scheduledPointer = undefined;
        activePrice = undefined;
        if (popup) popup.hidden = true;
    }

    function trackPointer(event) {
        if (event.pointerType === 'touch') return;
        scheduledPointer = { x: event.clientX, y: event.clientY, path: event.composedPath() };
        if (pointerFrame) return;
        pointerFrame = requestAnimationFrame(() => {
            pointerFrame = undefined;
            const pointer = scheduledPointer;
            if (activePrice?.rects.some((rect) => containsPoint(rect, pointer.x, pointer.y)) &&
                activePrice.nodes.every(({ node, value }) => node.isConnected && node.textContent === value)) {
                activePrice.x = pointer.x;
                activePrice.y = pointer.y;
                if (popup && !popup.hidden) positionPopup();
                if (targetCurrencies(activePrice.code).length) refreshRates();
                return;
            }
            activePrice = priceAtPointer(pointer);
            if (!activePrice) {
                if (popup) popup.hidden = true;
                return;
            }
            renderActivePrice();
            if (targetCurrencies(activePrice.code).length) refreshRates();
        });
    }

    function targetCurrencies(source) {
        return [...new Set([settings.main, ...settings.extra])].filter((code) => code !== source);
    }

    function formatterFor(code) {
        if (!formatters.has(code)) {
            formatters.set(code, new Intl.NumberFormat(LOCALE, {
                style: 'currency', currency: code, currencyDisplay: 'narrowSymbol',
            }));
        }
        return formatters.get(code);
    }

    function ensurePopup() {
        if (popup?.isConnected) return;
        popup = document.createElement('div');
        popup.hidden = true;
        popup.setAttribute('aria-hidden', 'true');
        const shadow = popup.attachShadow({ mode: 'closed' });
        const style = new CSSStyleSheet();
        style.replaceSync(`
            :host {
                all: initial !important;
                display: block !important;
                position: fixed !important;
                inset: var(--currency-hover-y, 0px) auto auto var(--currency-hover-x, 0px) !important;
                z-index: 2147483647 !important;
                pointer-events: none !important;
                direction: ltr !important;
            }
            :host([hidden]) { display: none !important; }
            .panel {
                box-sizing: border-box;
                width: max-content;
                max-width: min(300px, calc(100vw - 16px));
                max-height: calc(100vh - 16px);
                overflow: hidden;
                padding: 7px 11px;
                border: 1px solid #536273;
                border-radius: 10px;
                background: #17212c;
                color: #edf2f8;
                box-shadow: 0 4px 18px #0005;
                font: 13px/1.4 system-ui, sans-serif;
                font-variant-numeric: tabular-nums;
            }
            .row {
                display: flex;
                justify-content: space-between;
                align-items: baseline;
                gap: 14px;
                padding: 2px 0;
            }
            .main { color: #a8f4ce; font-size: 18px; font-weight: 700; }
            .code { color: #bdccd9; font-size: 11px; }
            .main .code { color: inherit; }
            .status { color: #bdccd9; padding: 2px 0; }
            .row + .status { margin-top: 3px; font-size: 11px; }
        `);
        shadow.adoptedStyleSheets = [style];
        panel = document.createElement('div');
        panel.className = 'panel';
        shadow.append(panel);
        document.documentElement.append(popup);
    }

    function showStatus(message) {
        const status = document.createElement('div');
        status.className = 'status';
        status.textContent = message;
        panel.append(status);
    }

    function renderActivePrice() {
        if (!activePrice) return;
        const { code, amount } = activePrice;
        const targets = targetCurrencies(code);
        if (!targets.length) {
            if (popup) popup.hidden = true;
            return;
        }
        ensurePopup();
        panel.replaceChildren();

        const sourceRate = getRate(code);
        const rows = sourceRate ? targets.filter((target) => getRate(target)) : [];
        for (const target of rows) {
            const converted = amount * (getRate(target) / sourceRate);
            if (!Number.isFinite(converted)) continue;
            const row = document.createElement('div');
            row.className = target === settings.main ? 'row main' : 'row';
            const value = document.createElement('span');
            const label = document.createElement('span');
            label.className = 'code';
            const parts = formatterFor(target).formatToParts(converted);
            const symbol = parts.find((part) => part.type === 'currency')?.value;
            value.textContent = symbol === target
                ? parts.filter((part) => part.type !== 'currency').map((part) => part.value).join('').trim()
                : parts.map((part) => part.value).join('');
            label.textContent = target;
            row.append(value, label);
            panel.append(row);
        }

        if (panel.childElementCount) {
            if (cache.error) showStatus('Сохранённые курсы · обновление недоступно');
            const missing = targets.filter((target) => !getRate(target));
            if (missing.length) showStatus(`Нет курса: ${missing.join(', ')}`);
        } else if (!GM_getValue(API_KEY_STORAGE_KEY, '')) {
            showStatus('В меню Tampermonkey выберите «Ключ ExchangeRate-API…».');
        } else if (cache.error) {
            showStatus(cache.error);
            const retry = new Intl.DateTimeFormat(LOCALE, { dateStyle: 'short', timeStyle: 'short' })
                .format(nextRequestAt(cache));
            showStatus(`Следующая попытка после ${retry}`);
        } else if (cache.owner && Date.now() - cache.attemptedAt > REQUEST_TIMEOUT + 3000) {
            showStatus('Загрузка курсов прервалась. Повтор через сутки после запроса.');
        } else if (cache.rates && !cache.owner && Date.now() < nextRequestAt(cache)) {
            showStatus('Для этой цены нет курса в сохранённой таблице.');
        } else {
            showStatus('Загружаю курсы…');
        }

        popup.hidden = false;
        positionPopup();
    }

    function positionPopup() {
        const { x, y } = activePrice;
        const { width, height } = panel.getBoundingClientRect();
        const viewport = document.documentElement;
        const margin = 8;
        const offset = 14;
        const left = x + offset + width + margin <= viewport.clientWidth ? x + offset : x - offset - width;
        const top = y + offset + height + margin <= viewport.clientHeight ? y + offset : y - offset - height;
        popup.style.setProperty('--currency-hover-x', `${Math.max(margin, left)}px`);
        popup.style.setProperty('--currency-hover-y', `${Math.max(margin, top)}px`);
    }
})();
