"use strict";

(() => {
    const cookieName = "macro_monitor_visibility";
    const directory = new URL("./", window.location.href).pathname;
    const secure = window.location.protocol === "https:" ? "; Secure" : "";
    const panel = document.getElementById("display-settings");
    const settingsList = document.getElementById("display-settings-list");
    const menu = document.getElementById("settings-menu");
    const empty = document.getElementById("dashboard-empty");
    const mobile = window.matchMedia("(max-width: 820px)");
    const controls = [...document.querySelectorAll(".dashboard > section.card[aria-labelledby]")].map((card) => {
        const heading = document.getElementById(card.getAttribute("aria-labelledby"));
        const key = heading.textContent.trim();
        if (!card.id) card.id = heading.id + "-card";

        const label = document.createElement("label");
        label.className = "display-option";
        const name = document.createElement("span");
        name.textContent = key;
        const input = document.createElement("input");
        input.type = "checkbox";
        input.setAttribute("role", "switch");
        input.setAttribute("aria-controls", card.id);
        label.append(name, input);
        settingsList.append(label);
        return { input, key, card };
    });
    let preferences;

    function readCookie() {
        try {
            const prefix = cookieName + "=";
            const entry = document.cookie.split(";").map((part) => part.trim()).find((part) => part.startsWith(prefix));
            if (!entry) return null;
            const saved = JSON.parse(decodeURIComponent(entry.slice(prefix.length)));
            return saved && typeof saved === "object" && !Array.isArray(saved) ? saved : null;
        } catch {
            return null;
        }
    }

    function defaultsForMissing(saved) {
        return Object.fromEntries(controls.map(({ key }) => [key, saved?.[key] === 0 ? 0 : 1]));
    }

    function save(state) {
        const value = encodeURIComponent(JSON.stringify(state));
        try {
            document.cookie = `${cookieName}=${value}; Max-Age=31536000; Path=${directory}; SameSite=Lax${secure}`;
        } catch {
            // The controls still work for the current page if the browser blocks cookies.
        }
    }

    function apply(preferences) {
        for (const { input, key, card } of controls) {
            input.checked = preferences[key] === 1;
            card.hidden = !input.checked;
        }
        empty.hidden = controls.some(({ input }) => input.checked);
    }

    function restore() {
        const saved = readCookie();
        preferences = defaultsForMissing(saved);
        apply(preferences);
        if (!saved || Object.keys(saved).length !== controls.length ||
            controls.some(({ key }) => saved[key] !== preferences[key])) {
            save(preferences);
        }
    }

    function setMenu(open) {
        panel.dataset.open = String(open);
        menu.setAttribute("aria-expanded", String(open));
    }

    for (const { input, key } of controls) {
        input.addEventListener("change", () => {
            preferences = defaultsForMissing(readCookie() ?? preferences);
            preferences[key] = Number(input.checked);
            save(preferences);
            apply(preferences);
        });
    }
    menu.addEventListener("click", () => setMenu(panel.dataset.open !== "true"));
    document.addEventListener("pointerdown", (event) => {
        if (mobile.matches && panel.dataset.open === "true" && !panel.contains(event.target) && !menu.contains(event.target)) {
            setMenu(false);
        }
    });
    document.addEventListener("keydown", (event) => {
        if (event.key === "Escape" && mobile.matches && panel.dataset.open === "true") {
            setMenu(false);
            menu.focus();
        }
    });
    mobile.addEventListener("change", () => setMenu(false));
    window.addEventListener("pageshow", (event) => {
        if (event.persisted) restore();
    });
    restore();
})();
