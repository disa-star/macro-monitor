"use strict";

const openingComparison = (() => {
    const get = (id) => document.getElementById(id);
    const header = document.querySelector(".masthead");
    const viewport = get("comparison-viewport");
    const pages = get("comparison-pages");
    const today = get("dashboard-today");
    const previous = get("dashboard-previous");
    const settings = get("display-settings");
    const empty = get("dashboard-empty");
    const time = get("dashboard-updated");
    const timeLabel = get("dashboard-updated-label");
    const mobile = window.matchMedia("(max-width: 820px)");
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let enabled = false;
    let showingPrevious = false;
    let nudgeAnimations = [];
    let todayTime;
    let archived = null;
    let archivedFromRefresh = false;
    let archiveRequest;
    const yieldComparison = createChartComparison();
    const trackerComparison = createChartComparison();
    const rotationComparison = createChartComparison();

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
        mountYield(find, warm ? snapshot.yields : undefined, warm, yieldComparison.addPanel());
        mountMarketTracker(find, warm ? snapshot.probabilities : undefined, warm, trackerComparison.addPanel());
        mountSectorRotation(find, warm ? snapshot.rotation : undefined, rotationComparison.addPanel());
    }

    function isTimestamp(value) {
        return typeof value === "string" && refreshTime.test(value) && Number.isFinite(Date.parse(value));
    }

    function renderHeader() {
        const warm = enabled && mobile.matches && showingPrevious;
        header.dataset.openingView = warm ? "previous" : "today";
        const archiveLabel = archivedFromRefresh ? "历史备份（北京时间）" : "开盘前快照（北京时间）";
        timeLabel.textContent = warm ? archiveLabel : "上次更新时间（北京时间）";
        const value = warm ? archived?.updated_at : todayTime;
        if (value) time.dateTime = value; else time.removeAttribute("datetime");
        time.textContent = value ? beijingTime.format(new Date(value))
            : (warm ? !archiveRequest : todayTime === undefined) ? "载入中…"
                : warm ? "暂无快照" : "暂不可用";
        viewport.tabIndex = enabled && mobile.matches ? 0 : -1;
        today.inert = warm;
        previous.inert = !enabled || (mobile.matches && !warm);
    }

    function moveTo(warm) {
        viewport.scrollTo({ left: warm ? 0 : viewport.clientWidth, behavior: "instant" });
        showingPrevious = warm;
        renderHeader();
    }

    function loadArchive() {
        if (archiveRequest) return;
        const validSnapshot = (item) => item === null ||
            (isoDate.test(item?.session) && isTimestamp(item.updated_at) && item.yields && item.probabilities && item.rotation);
        const valid = (data) => data && validSnapshot(data.previous) && validSnapshot(data.previous_refresh ?? null);
        archiveRequest = repositorySnapshot("opening-snapshots.json", valid).then(({ data }) => {
            archived = data?.previous ?? data?.previous_refresh;
            archivedFromRefresh = Boolean(!data?.previous && data?.previous_refresh);
            if (archived) {
                const formatted = `北京时间 ${beijingTime.format(new Date(archived.updated_at))}`;
                get("previous-heading").textContent = archivedFromRefresh ? "上次更新备份" : "上次开盘";
                get("previous-date").textContent = archivedFromRefresh ? formatted : `美股交易日 ${archived.session} · ${formatted}`;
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
        for (const comparison of [yieldComparison, trackerComparison, rotationComparison]) {
            comparison.setEnabled(enabled);
        }
        cancelNudge();
        showingPrevious = false;
        if (enabled) loadArchive();
        if (mobile.matches) moveTo(false);
        else renderHeader();
        if (enabled && fromSwitch && mobile.matches && !reducedMotion.matches) nudgePage();
    }

    function cancelNudge() {
        for (const animation of nudgeAnimations) animation.cancel();
        nudgeAnimations = [];
        delete viewport.dataset.nudging;
    }

    function nudgePage() {
        // Move the visible surfaces while keeping the viewport in place so the left pane peeks through.
        viewport.dataset.nudging = "true";
        viewport.scrollLeft = viewport.clientWidth;
        const frames = [
            { transform: "translateX(0)" },
            { transform: "translateX(28px)", offset: .45 },
            { transform: "translateX(0)" },
        ];
        const animations = [header, pages, settings, empty].filter((element) => element.getClientRects().length)
            .map((element) => element.animate(frames, { duration: 500, easing: "ease-in-out" }));
        nudgeAnimations = animations;
        animations[0].onfinish = () => {
            if (nudgeAnimations !== animations) return;
            nudgeAnimations = [];
            delete viewport.dataset.nudging;
        };
    }

    viewport.addEventListener("scroll", () => {
        if (!enabled || !mobile.matches) return;
        const warm = viewport.scrollLeft < viewport.clientWidth / 2;
        if (warm !== showingPrevious) {
            showingPrevious = warm;
            renderHeader();
        }
    }, { passive: true });
    viewport.addEventListener("pointerdown", cancelNudge, { passive: true });
    mobile.addEventListener("change", () => {
        cancelNudge();
        if (enabled && mobile.matches) moveTo(false);
        else renderHeader();
    });
    let lastWidth = viewport.clientWidth;
    new ResizeObserver(() => {
        const width = viewport.clientWidth;
        if (width !== lastWidth && enabled && mobile.matches) moveTo(showingPrevious);
        lastWidth = width;
    }).observe(viewport);

    mountColumns("");
    repositorySnapshot("dashboard-update.json", (data) => isTimestamp(data?.updated_at)).then(({ data }) => {
        todayTime = data?.updated_at ?? null;
        get("today-date").textContent = todayTime ? `北京时间 ${beijingTime.format(new Date(todayTime))}` : "更新时间暂不可用";
        renderHeader();
    });

    return { setEnabled };
})();
