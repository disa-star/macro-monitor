"use strict";

const openingComparison = (() => {
    const get = (id) => document.getElementById(id);
    const header = document.querySelector(".masthead");
    const viewport = get("comparison-viewport");
    const pages = get("comparison-pages");
    const today = get("dashboard-today");
    const previous = get("dashboard-previous");
    const switcher = get("opening-switch");
    const time = get("dashboard-updated");
    const timeLabel = get("dashboard-updated-label");
    const mobile = window.matchMedia("(max-width: 820px)");
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let enabled = false;
    let showingPrevious = false;
    let previewPending = false;
    let preview;
    let todayTime;
    let archived = null;
    let archiveRequest;

    for (const card of get("today-cards").querySelectorAll(":scope > section.card[aria-labelledby]")) {
        if (!card.id) card.id = card.getAttribute("aria-labelledby").split(/\s+/)[0] + "-card";
        const copy = card.cloneNode(true);
        const attributes = ["for", "aria-labelledby", "aria-describedby", "aria-controls"];
        for (const node of [copy, ...copy.querySelectorAll("[id],[for],[aria-labelledby],[aria-describedby],[aria-controls]")]) {
            if (node.id) node.id = "previous-" + node.id;
            for (const attr of attributes) {
                if (node.hasAttribute(attr)) {
                    node.setAttribute(attr, node.getAttribute(attr).split(/\s+/).map((id) => "previous-" + id).join(" "));
                }
            }
        }
        get("previous-cards").append(copy);
    }

    function mountColumns(prefix, snapshot) {
        const find = (id) => get(prefix + id);
        const warm = prefix === "previous-";
        mountYield(find, snapshot?.yields, warm);
        mountMarketTracker(find, snapshot?.probabilities, warm);
        mountSectorRotation(find, snapshot?.rotation);
    }

    function isTimestamp(value) {
        return typeof value === "string" && refreshTime.test(value) && Number.isFinite(Date.parse(value));
    }

    function renderHeader() {
        const warm = enabled && mobile.matches && showingPrevious;
        header.dataset.openingView = warm ? "previous" : "today";
        timeLabel.textContent = warm ? "开盘前快照（北京时间）" : "上次更新时间（北京时间）";
        const value = warm ? archived?.updated_at : todayTime;
        if (value) time.dateTime = value; else time.removeAttribute("datetime");
        time.textContent = value ? beijingTime.format(new Date(value))
            : (warm ? !archiveRequest : todayTime === undefined) ? "载入中…"
                : warm ? "暂无快照" : "暂不可用";
        switcher.textContent = warm ? "今日" : "上次开盘";
        switcher.setAttribute("aria-label", warm ? "切换到今日信息" : "切换到上次开盘信息");
        today.inert = warm;
        previous.inert = !enabled || (mobile.matches && !warm);
    }

    function moveTo(warm, smooth) {
        viewport.scrollTo({ left: warm ? 0 : viewport.clientWidth, behavior: smooth ? "smooth" : "instant" });
        if (!smooth) {
            showingPrevious = warm;
            renderHeader();
        }
    }

    function loadArchive() {
        if (archiveRequest) return;
        const valid = (data) => data && (data.previous === null ||
            (isoDate.test(data.previous?.session) && isTimestamp(data.previous.updated_at) &&
                data.previous.yields && data.previous.probabilities && data.previous.rotation));
        archiveRequest = repositorySnapshot("opening-snapshots.json", valid).then(({ data }) => {
            archived = data?.previous;
            if (archived) {
                get("previous-date").textContent = `美股交易日 ${archived.session} · 北京时间 ${beijingTime.format(new Date(archived.updated_at))}`;
                get("previous-cards").hidden = false;
                mountColumns("previous-", archived);
            } else {
                get("previous-date").textContent = data ? "暂无开盘快照" : "快照暂不可用";
                const message = get("previous-message");
                message.textContent = data ? "上一交易日的开盘前快照尚未保存。"
                    : "暂时无法读取开盘快照，请刷新页面重试。";
                message.hidden = false;
            }
            renderHeader();
        });
    }

    function setEnabled(next, fromSwitch = false) {
        if (next === enabled) return;
        enabled = next;
        document.body.dataset.compare = String(enabled);
        preview?.cancel();
        previewPending = next && fromSwitch && mobile.matches;
        showingPrevious = false;
        if (enabled) loadArchive();
        if (mobile.matches) moveTo(false, false);
        else renderHeader();
    }

    function menuClosed() {
        if (!previewPending) return;
        previewPending = false;
        if (!enabled || !mobile.matches || showingPrevious || reducedMotion.matches) return;
        preview = pages.animate([
            { transform: "translateX(0)" },
            { transform: "translateX(30px)", offset: .45 },
            { transform: "translateX(0)" },
        ], { duration: 520, easing: "ease-in-out" });
    }

    viewport.addEventListener("scroll", () => {
        if (!enabled || !mobile.matches) return;
        const warm = viewport.scrollLeft < viewport.clientWidth / 2;
        if (warm !== showingPrevious) {
            showingPrevious = warm;
            renderHeader();
        }
    }, { passive: true });
    viewport.addEventListener("pointerdown", () => preview?.cancel(), { passive: true });
    switcher.addEventListener("click", () => moveTo(!showingPrevious, !reducedMotion.matches));
    mobile.addEventListener("change", () => {
        preview?.cancel();
        if (enabled && mobile.matches) moveTo(false, false);
        else renderHeader();
    });
    let lastWidth = viewport.clientWidth;
    new ResizeObserver(() => {
        const width = viewport.clientWidth;
        if (width !== lastWidth && enabled && mobile.matches) moveTo(showingPrevious, false);
        lastWidth = width;
    }).observe(viewport);

    mountColumns("");
    repositorySnapshot("dashboard-update.json", (data) => isTimestamp(data?.updated_at)).then(({ data }) => {
        todayTime = data?.updated_at ?? null;
        get("today-date").textContent = todayTime ? `北京时间 ${beijingTime.format(new Date(todayTime))}` : "更新时间暂不可用";
        renderHeader();
    });

    return { setEnabled, menuClosed };
})();
