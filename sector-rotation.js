"use strict";

function mountSectorRotation(find, archive, comparison) {
    const palette = ["#2F467A", "#1B8B77", "#F06A5A", "#4DBBD5", "#F5B297", "#C7BCF5",
        "#8751A6", "#A27600", "#536D43", "#B94F93", "#087799", "#944226"];
    const byId = (id) => find(`rrg-${id}`);
    const periodButtons = [...byId("periods").querySelectorAll("button")];
    const rotationChart = byId("chart");
    const relativeChart = byId("relative");
    const shortDate = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
    const indexValue = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });
    const changeValue = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: "exceptZero" });

    function validSnapshot(data) {
        if (!data) return false;
        const daily = data.daily_dates;
        const weekly = data.weekly_dates;
        if (data.benchmark !== "SPY" || !isoDate.test(data.date)) return false;
        const firstGap = Date.parse(daily?.[0]) - Date.parse(priorMonth(data.date, 6));
        return firstGap >= 0 && firstGap <= 7 * 86_400_000 &&
            daily?.length >= 2 && weekly?.length >= 2 &&
            daily.at(-1) === data.date && weekly.at(-1) === data.date &&
            daily.every((day, index) => isoDate.test(day) && (!index || daily[index - 1] < day)) &&
            weekly.every((day, index) => isoDate.test(day) && (!index || weekly[index - 1] < day)) &&
            data.sectors?.length === 12 && new Set(data.sectors.map(({ ticker }) => ticker)).size === 12 &&
            data.sectors.some(({ ticker }) => ticker === "XSOX") &&
            data.sectors.every(({ ticker, name, label, relative, rotation }) =>
                /^[A-Z]{3,4}$/.test(ticker) && typeof name === "string" && typeof label === "string" &&
                relative?.length === daily.length && relative.every((value) => Number.isFinite(value) && value > 0) &&
                rotation?.length === weekly.length && rotation.every((point) => point.length === 2 && point.every(Number.isFinite)));
    }

    function priorMonth(day, count) {
        const [year, month, date] = day.split("-").map(Number);
        const last = new Date(Date.UTC(year, month - count, 0)).getUTCDate();
        return new Date(Date.UTC(year, month - 1 - count, Math.min(date, last))).toISOString().slice(0, 10);
    }

    function smooth(values, radius) {
        return values.map((value, index) => {
            // Use a centered triangular filter and shrink it symmetrically at the ends.
            const span = Math.min(radius, index, values.length - index - 1);
            if (!span) return value;
            let weighted = 0;
            for (let offset = -span; offset <= span; offset++) {
                weighted += values[index + offset] * (span + 1 - Math.abs(offset));
            }
            return weighted / ((span + 1) ** 2);
        });
    }

    function size(chart) {
        const width = Math.round(chart.getBoundingClientRect().width);
        return { width, height: width < 300 ? 236 : 267 };
    }

    function finish(chart, width, height, nodes) {
        chart.setAttribute("viewBox", `0 0 ${width} ${height}`);
        chart.setAttribute("height", height);
        chart.replaceChildren(...nodes);
    }

    function extent(values) {
        const excursion = Math.max(0, ...values.map((value) => Math.abs(value - 100)));
        const step = [.5, 1, 2, 2.5, 5, 10, 20, 40, 80].find((size) => (excursion + .2) / size <= 4)
            ?? Math.ceil((excursion + .2) / 4);
        return { step, intervals: Math.max(2, Math.ceil((excursion + .2) / step)) };
    }

    function trace(points, color, width, dash = "") {
        return svg("polyline", { points: points.map((point) => point.join(",")).join(" "), fill: "none",
            stroke: color, "stroke-width": width, "stroke-linecap": "round",
            "stroke-linejoin": "round", "stroke-dasharray": dash });
    }

    function drawRotation(sectors, date, sources) {
        const { width, height } = size(rotationChart);
        if (!width) return;
        const left = 48, right = width - 9, top = 9, bottom = height - 41;
        const trails = sources.flatMap(({ trails }) => trails.flatMap(({ trail }) => trail));
        const xAxis = extent(trails.map(([x]) => x));
        const yAxis = extent(trails.map(([, y]) => y));
        const midX = (left + right) / 2, midY = (top + bottom) / 2;
        const x = (value) => midX + (value - 100) * (right - left) / (2 * xAxis.step * xAxis.intervals);
        const y = (value) => midY - (value - 100) * (bottom - top) / (2 * yAxis.step * yAxis.intervals);
        const label = { "font-size": 10, fill: "#525e72" };
        const nodes = [];
        const quadrants = [
            ["Improving", left, top, "#eef6fa", "#2f6277"],
            ["Leading", midX, top, "#eaf6ef", "#225c43"],
            ["Lagging", left, midY, "#fcf0ee", "#8d4841"],
            ["Weakening", midX, midY, "#fff7e9", "#765419"],
        ];
        for (const [name, qx, qy, fill, ink] of quadrants) {
            nodes.push(svg("rect", { x: qx, y: qy, width: right - midX, height: bottom - midY, fill }));
            const isTop = qy === top;
            const isLeft = qx === left;
            nodes.push(svg("text", { x: isLeft ? left + 6 : right - 6, y: isTop ? top + 13 : bottom - 7,
                "text-anchor": isLeft ? "start" : "end", ...label, fill: ink, "font-weight": 650 }, name));
        }
        for (let i = -xAxis.intervals; i <= xAxis.intervals; i++) {
            const value = 100 + i * xAxis.step;
            const column = x(value);
            nodes.push(svg("line", { x1: column, x2: column, y1: top, y2: bottom, stroke: i ? "#dbe3ec" : "#7889a2" }));
            if (!i || width >= 315 || i % 2 === 0) {
                nodes.push(svg("text", { x: column, y: bottom + 13, "text-anchor": "middle", ...label }, indexValue.format(value)));
            }
        }
        for (let i = -yAxis.intervals; i <= yAxis.intervals; i++) {
            const value = 100 + i * yAxis.step;
            const row = y(value);
            nodes.push(svg("line", { x1: left, x2: right, y1: row, y2: row, stroke: i ? "#dbe3ec" : "#7889a2" }));
            nodes.push(svg("text", { x: left - 5, y: row + 3, "text-anchor": "end", ...label }, indexValue.format(value)));
        }
        nodes.push(svg("text", { x: midX, y: height - 3, "text-anchor": "middle", ...label }, "RS-Ratio"));
        nodes.push(svg("text", { transform: `translate(12 ${midY}) rotate(-90)`, "text-anchor": "middle", ...label }, "RS-Momentum"));

        for (const { ticker, name, color, trail } of sectors) {
            const points = trail.map(([ratio, momentum]) => [x(ratio), y(momentum)]);
            const [cx, cy] = points.at(-1);
            const group = svg("g", { class: "rrg-trail", "data-symbol": ticker });
            const line = trace(points, color, 1.35);
            line.setAttribute("class", "rrg-complete-trail");
            line.setAttribute("opacity", .52);
            const recent = trace(points.slice(-4), color, 1.9);
            recent.setAttribute("opacity", .9);
            const end = svg("circle", { cx, cy, r: 4, fill: color, stroke: "white", "stroke-width": 1.2 });
            const [ratio, momentum] = trail.at(-1);
            end.append(svg("title", {}, `${ticker} · ${name} · ${date} · RS-Ratio ${ratio.toFixed(2)} · RS-Momentum ${momentum.toFixed(2)}`));
            group.append(line, recent, end);
            nodes.push(group);
        }
        finish(rotationChart, width, height, nodes);
    }

    function drawRelative(ranked, days, topCount, sources) {
        const { width, height } = size(relativeChart);
        if (!width) return;
        const left = 34, right = width - 20, top = 11, bottom = height - 25;
        const values = sources.flatMap(({ ranked }) => ranked.flatMap(({ displayed }) => displayed));
        const min = Math.min(100, ...values), max = Math.max(100, ...values);
        const step = [.5, 1, 2, 2.5, 5, 10, 20, 40, 80].find((candidate) => (max - min) / candidate <= 5) ?? 100;
        const first = Math.floor((min - .08 * step) / step);
        const last = Math.ceil((max + .08 * step) / step);
        const dates = days.map(Date.parse);
        const ticks = chartDateTicks(sources.flatMap(({ dates }) => dates));
        const start = ticks[0], end = ticks.at(-1);
        const x = (time) => start === end ? (left + right) / 2 : left + (time - start) * (right - left) / (end - start);
        const y = (value) => bottom - (value / step - first) * (bottom - top) / (last - first);
        const label = { "font-size": 10, fill: "#525e72" };
        const nodes = [];
        for (let i = first; i <= last; i++) {
            const value = i * step;
            const row = y(value);
            nodes.push(svg("line", { x1: left, x2: right, y1: row, y2: row, stroke: value === 100 ? "#7889a2" : "#e1e6ef" }));
            nodes.push(svg("text", { x: left - 5, y: row + 3, "text-anchor": "end", ...label }, indexValue.format(value)));
        }
        if (!Number.isInteger(100 / step)) {
            nodes.push(svg("line", { x1: left, x2: right, y1: y(100), y2: y(100), stroke: "#7889a2" }));
        }
        for (const date of ticks) {
            nodes.push(svg("text", { x: x(date), y: height - 7, "text-anchor": "middle", ...label }, shortDate.format(date)));
        }
        for (const [i, { ticker, name, color, indexed, displayed }] of ranked.entries()) {
            const line = trace(displayed.map((value, point) => [x(dates[point]), y(value)]), color, 2.15, i < topCount ? "" : "5 3");
            line.setAttribute("class", "rrg-relative-trace");
            line.setAttribute("data-symbol", ticker);
            line.append(svg("title", {}, `${ticker} · ${name} · ${changeValue.format(indexed.at(-1) - 100)}% vs SPY`));
            nodes.push(line);
        }
        finish(relativeChart, width, height, nodes);
    }

    function swatch(color) {
        const chip = document.createElement("span");
        chip.className = "rrg-swatch";
        chip.style.setProperty("--sector", color);
        chip.setAttribute("aria-hidden", "true");
        return chip;
    }

    function ranking(title, entries) {
        const block = document.createElement("div");
        const heading = document.createElement("h4");
        heading.textContent = title;
        const list = document.createElement("ul");
        for (const { ticker, name, label, color, indexed } of entries) {
            const item = document.createElement("li");
            const sector = document.createElement("span");
            const value = document.createElement("span");
            item.title = `${ticker} · ${name}`;
            item.dataset.symbol = ticker;
            sector.lang = "zh-CN";
            sector.textContent = label;
            value.textContent = `${changeValue.format(indexed.at(-1) - 100)}%`;
            item.append(swatch(color), sector, value);
            list.append(item);
        }
        block.append(heading, list);
        return block;
    }

    function startCharts(data) {
        const sectors = data.sectors.map((sector, index) => ({ ...sector, color: palette[index] }));
        const hidden = new Set();
        let trails, ordered, dates;

        function update() {
            const visible = ordered.filter(({ ticker }) => !hidden.has(ticker));
            const topCount = Math.min(3, Math.ceil(visible.length / 2));
            const bottomCount = Math.min(3, visible.length - topCount);
            const top = visible.slice(0, topCount);
            const bottom = visible.slice(visible.length - bottomCount).reverse();
            const rankings = byId("rankings");
            rankings.hidden = visible.length === 0;
            const groups = top.length ? [ranking(`Top ${top.length}`, top)] : [];
            if (bottom.length) groups.push(ranking(`Bottom ${bottom.length}`, bottom));
            rankings.replaceChildren(...groups);
            byId("selection").hidden = visible.length !== 0;
            const visibleTrails = trails.filter(({ ticker }) => !hidden.has(ticker));
            const ranked = [...top, ...bottom];
            comparison.update({ trails: visibleTrails, ranked, dates }, (sources) => {
                drawRotation(visibleTrails, data.date, sources);
                drawRelative(ranked, dates, topCount, sources);
            });
        }

        function setWindow(months) {
            const start = priorMonth(data.date, months);
            const dailyStart = data.daily_dates.findIndex((day) => day >= start);
            const weeklyStart = data.weekly_dates.findIndex((day) => day >= start);
            dates = data.daily_dates.slice(dailyStart);

            // Every window uses the same light filter as the one-month view.
            trails = sectors.map((sector) => {
                const points = sector.rotation.slice(weeklyStart);
                const x = smooth(points.map(([value]) => value), 1);
                const y = smooth(points.map(([, value]) => value), 1);
                return { ...sector, trail: x.map((value, index) => [value, y[index]]) };
            });
            ordered = sectors.map((sector) => {
                const indexed = sector.relative.slice(dailyStart).map((value) => 100 * (value / sector.relative[dailyStart]));
                return { ...sector, indexed, displayed: smooth(indexed, 2) };
            }).sort((a, b) => (b.indexed.at(-1) - a.indexed.at(-1)) || a.ticker.localeCompare(b.ticker));
            for (const button of periodButtons) {
                button.setAttribute("aria-pressed", Number(button.dataset.months) === months);
            }
            update();
        }

        for (const { ticker, name, label, color } of sectors) {
            const button = document.createElement("button");
            button.type = "button";
            button.lang = "zh-CN";
            button.title = `${ticker} · ${name}`;
            button.setAttribute("aria-label", `${label} · ${ticker}`);
            button.setAttribute("aria-pressed", "true");
            button.append(swatch(color), label);
            button.addEventListener("click", () => {
                if (!hidden.delete(ticker)) hidden.add(ticker);
                button.setAttribute("aria-pressed", !hidden.has(ticker));
                update();
            });
            byId("sectors").append(button);
        }
        byId("observation").textContent = `Data as of ${data.date}`;
        byId("content").hidden = false;
        for (const button of periodButtons) button.addEventListener("click", () => setWindow(Number(button.dataset.months)));
        setWindow(1);
        new ResizeObserver(comparison.render).observe(byId("content"));
    }

    async function load() {
        const snapshot = await loadWidgetData("sector-rotation.json", validSnapshot, archive,
            byId("status"), "Sector rotation could not be loaded.");
        if (snapshot) startCharts(snapshot);
    }

    load();
}
