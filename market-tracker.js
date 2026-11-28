"use strict";

(() => {
    const byId = (name) => document.getElementById(`tracker-${name}`);
    const buttons = [...document.querySelectorAll("[data-tracker-view]")];
    const quarter = byId("quarter");
    const moveChart = byId("move-chart");
    const pathChart = byId("path-chart");
    const cutColor = "#1B8B77";
    const hikeColor = "#F06A5A";
    const pathColor = "#2F467A";
    const monthDay = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
    const monthYear = new Intl.DateTimeFormat("en-US", { month: "short", year: "2-digit", timeZone: "UTC" });
    const number = (value) => `${percent.format(value)}%`;
    const validProbability = (value) => Number.isFinite(value) && value >= 0 && value <= 100;

    function validSnapshot(data) {
        return isoDate.test(data.date) && typeof data.current_target_bps === "string" &&
            data.contracts?.length === 4 && data.contracts.every((contract) =>
                isoDate.test(contract.start) && contract.history?.length >= 2 &&
                contract.history.at(-1).date === data.date && contract.history.every((point) =>
                    isoDate.test(point.date) && validProbability(point.cut) && validProbability(point.hike)) &&
                contract.ranges?.length > 0 && contract.ranges.every((bin) =>
                    typeof bin.range === "string" && validProbability(bin.probability)) &&
                ["expected", "p25", "p75"].every((key) => Number.isFinite(contract.sofr?.[key])));
    }

    function plot(chart, left, right, low, high, ticks, labels, data) {
        const width = Math.round(chart.getBoundingClientRect().width);
        if (!width) return;

        const height = width < 550 ? 175 : 225;
        const x = (value) => 43 + (width - 66) * (value - left) / (right - left);
        const y = (value) => height - 29 - (height - 42) * (value - low) / (high - low);
        const style = { fill: "#525e72", "font-size": width < 400 ? 9 : 11 };
        const nodes = [];
        for (const [value, label] of ticks) {
            const row = y(value);
            nodes.push(svg("line", { x1: x(left), x2: x(right), y1: row, y2: row, stroke: "#e1e6ef" }));
            nodes.push(svg("text", { x: x(left) - 6, y: row + 3, "text-anchor": "end", ...style }, label));
        }
        for (const [value, label] of labels) {
            nodes.push(svg("text", { x: x(value), y: height - 10, "text-anchor": "middle", ...style }, label));
        }
        chart.setAttribute("viewBox", `0 0 ${width} ${height}`);
        chart.setAttribute("height", height);
        chart.replaceChildren(...nodes, ...data(x, y));
    }

    function trace(values, x, y, color, dash = "") {
        const points = values.map(([key, value]) => `${x(key)},${y(value)}`).join(" ");
        return svg("polyline", { points, fill: "none", stroke: color, "stroke-width": 2.5,
            "stroke-dasharray": dash, "stroke-linejoin": "round", "stroke-linecap": "round" });
    }

    function drawMoves({ history }) {
        const times = history.map(({ date }) => Date.parse(date));
        const labels = [times[0], times[Math.floor(times.length / 2)], times.at(-1)]
            .map((time) => [time, monthDay.format(time)]);
        const ticks = [0, 25, 50, 75, 100].map((value) => [value, `${value}%`]);
        plot(moveChart, times[0], times.at(-1), 0, 100, ticks, labels, (x, y) => [
            trace(history.map(({ cut }, index) => [times[index], cut]), x, y, cutColor, "5 3"),
            trace(history.map(({ hike }, index) => [times[index], hike]), x, y, hikeColor),
        ]);
    }

    function drawRanges(contract) {
        const bars = contract.ranges.map(({ range, probability }) => {
            const item = document.createElement("li");
            const label = document.createElement("span");
            label.textContent = range.replaceAll("bps", "").replaceAll(" - ", "–") + " bp";
            const track = document.createElement("span");
            track.className = "tracker-bar-track";
            track.setAttribute("aria-hidden", "true");
            const bar = document.createElement("span");
            bar.className = "tracker-bar-fill";
            bar.style.width = `${probability}%`;
            track.append(bar);
            const value = document.createElement("span");
            value.textContent = number(probability);
            item.append(label, track, value);
            return item;
        });
        byId("range-bars").replaceChildren(...bars);
    }

    function drawPath(contracts) {
        const points = contracts.map(({ sofr }) => sofr);
        const lowest = Math.min(...points.map(({ expected, p25 }) => Math.min(expected, p25)));
        const highest = Math.max(...points.map(({ expected, p75 }) => Math.max(expected, p75)));
        const step = [0.1, 0.25, 0.5, 1, 2, 5].find((size) => (highest - lowest) / size <= 4) ?? 10;
        const first = Math.floor((lowest - step * .1) / step);
        const last = Math.ceil((highest + step * .1) / step);
        const ticks = Array.from({ length: last - first + 1 }, (_, index) => {
            const rate = (first + index) * step;
            return [rate, number(rate)];
        });
        const labels = contracts.map(({ start }, index) => [index, monthYear.format(Date.parse(start))]);
        plot(pathChart, 0, points.length - 1, first * step, last * step, ticks, labels, (x, y) => {
            const top = points.map(({ p75 }, index) => `${x(index)},${y(p75)}`);
            const bottom = points.map(({ p25 }, index) => `${x(index)},${y(p25)}`).reverse();
            const band = svg("polygon", { points: [...top, ...bottom].join(" "), fill: "#9AA2B2", opacity: .32 });
            const expected = trace(points.map((point, index) => [index, point.expected]), x, y, pathColor);
            const estimates = points.map(({ expected, p25, p75 }, index) => {
                const dot = svg("circle", { cx: x(index), cy: y(expected), r: 3, fill: pathColor });
                dot.append(svg("title", {}, `${contracts[index].start} · ${number(expected)} · P25–P75: ${number(p25)}–${number(p75)}`));
                return dot;
            });
            return [band, expected, ...estimates];
        });
    }

    function showTracker(data) {
        let view = "moves";
        const selected = () => data.contracts[quarter.selectedIndex];

        function renderChart() {
            if (view === "moves") drawMoves(selected());
            if (view === "path") drawPath(data.contracts);
        }

        function render() {
            const contract = selected();
            for (const name of ["moves", "ranges", "path"]) byId(name).hidden = name !== view;
            byId("quarter-control").hidden = view === "path";
            for (const button of buttons) {
                button.setAttribute("aria-pressed", button.dataset.trackerView === view);
            }
            if (view === "moves") {
                const { cut, hike } = contract.history.at(-1);
                byId("cut").textContent = number(cut);
                byId("hike").textContent = number(hike);
            } else if (view === "ranges") {
                drawRanges(contract);
            }
            renderChart();
        }

        for (const contract of data.contracts) quarter.add(new Option(contract.start, contract.start));
        quarter.addEventListener("change", render);
        for (const button of buttons) {
            button.addEventListener("click", () => {
                view = button.dataset.trackerView;
                render();
            });
        }
        const target = data.current_target_bps.split("-").map((value) => number(Number(value.trim()) / 100));
        byId("observation").textContent = `Data as of ${data.date} · Current target ${target.join("–")}`;
        byId("content").hidden = false;
        render();
        new ResizeObserver(renderChart).observe(byId("content"));
    }

    async function loadTracker() {
        const status = byId("status");
        const fallback = fetchSnapshot("./market-tracker.json", validSnapshot).catch(() => null);
        const url = "https://raw.githubusercontent.com/disa-star/macro-monitor/main/market-tracker.json";
        let data;
        try {
            data = await fetchSnapshot(url, validSnapshot);
            status.hidden = true;
        } catch {
            data = await fallback;
            status.textContent = data
                ? "Showing the snapshot bundled with this page."
                : "Market probabilities could not be loaded. Reload to try again.";
        }
        if (data) showTracker(data);
    }

    loadTracker();
})();
