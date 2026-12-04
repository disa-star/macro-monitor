"use strict";

function mountMarketTracker(find, archive, warm, comparison) {
    const byId = (name) => find(`tracker-${name}`);
    const buttons = [...byId("content").querySelectorAll("[data-tracker-view]")];
    const quarter = byId("quarter");
    const moveChart = byId("move-chart");
    const pathChart = byId("path-chart");
    const cutColor = "#1B8B77";
    const hikeColor = "#F06A5A";
    const pathColor = warm ? "#8B4B30" : "#2F467A";
    const monthDay = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
    const monthYear = new Intl.DateTimeFormat("en-US", { month: "short", year: "2-digit", timeZone: "UTC" });
    const number = (value) => `${percent.format(value)}%`;
    const validProbability = (value) => Number.isFinite(value) && value >= 0 && value <= 100;

    function validSnapshot(data) {
        return isoDate.test(data?.date) && typeof data.current_target_bps === "string" &&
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
        const x = (value) => left === right ? width / 2 : 43 + (width - 66) * (value - left) / (right - left);
        const y = (value) => height - 29 - (height - 42) * (value - low) / (high - low);
        const style = { fill: warm ? "#715947" : "#525e72", "font-size": width < 400 ? 9 : 11 };
        const nodes = [];
        for (const [value, label] of ticks) {
            const row = y(value);
            nodes.push(svg("line", { x1: x(left), x2: x(right), y1: row, y2: row, stroke: warm ? "#ebdbca" : "#e1e6ef" }));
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

    function drawMoves({ history }, sources) {
        const times = history.map(({ date }) => Date.parse(date));
        const dates = chartDateTicks(sources.flatMap(({ contract }) => contract.history.map(({ date }) => date)));
        const labels = dates.map((time) => [time, monthDay.format(time)]);
        const ticks = [0, 25, 50, 75, 100].map((value) => [value, `${value}%`]);
        plot(moveChart, dates[0], dates.at(-1), 0, 100, ticks, labels, (x, y) => [
            trace(history.map(({ cut }, index) => [times[index], cut]), x, y, cutColor, "5 3"),
            trace(history.map(({ hike }, index) => [times[index], hike]), x, y, hikeColor),
        ]);
    }

    function drawRanges(contract, sources) {
        const probabilities = new Map(contract.ranges.map(({ range, probability }) => [range, probability]));
        const bound = (range) => Number(range.match(/-?\d+(?:\.\d+)?/)?.[0]);
        const edge = (range) => range.startsWith("<") ? -1 : Number(range.startsWith(">"));
        const ranges = [...new Set(sources.flatMap(({ contract }) => contract.ranges.map(({ range }) => range)))]
            .sort((a, b) => bound(a) - bound(b) || edge(a) - edge(b) || a.localeCompare(b));
        const bars = ranges.map((range) => {
            const probability = probabilities.get(range);
            const item = document.createElement("li");
            const label = document.createElement("span");
            label.textContent = range.replaceAll("bps", "").replaceAll(" - ", "–") + " bp";
            const track = document.createElement("span");
            track.className = "tracker-bar-track";
            track.setAttribute("aria-hidden", "true");
            const bar = document.createElement("span");
            bar.className = "tracker-bar-fill";
            if (probability !== undefined) {
                bar.style.width = `${probability}%`;
                track.append(bar);
            }
            const value = document.createElement("span");
            value.textContent = probability === undefined ? "—" : number(probability);
            item.append(label, track, value);
            return item;
        });
        byId("range-bars").replaceChildren(...bars);
    }

    function drawPath(contracts, sources) {
        const points = contracts.map(({ sofr }) => sofr);
        const sharedContracts = sources.flatMap((source) => source.contracts);
        const values = sharedContracts.flatMap(({ sofr: { expected, p25, p75 } }) => [expected, p25, p75]);
        const lowest = Math.min(...values);
        const highest = Math.max(...values);
        const step = [0.1, 0.25, 0.5, 1, 2, 5].find((size) => (highest - lowest) / size <= 4) ?? 10;
        const first = Math.floor((lowest - step * .1) / step);
        const last = Math.ceil((highest + step * .1) / step);
        const tickStep = step / 2;
        const tickDecimals = Number.isInteger(tickStep * 100) ? 2 : 3;
        const ticks = Array.from({ length: (last - first) * 2 + 1 }, (_, index) => {
            const rate = (first * 2 + index) * tickStep;
            return [rate, `${rate.toFixed(tickDecimals)}%`];
        });
        const dates = chartDateTicks(sharedContracts.map(({ start }) => start), 4);
        const labels = dates.map((date) => [date, monthYear.format(date)]);
        const times = contracts.map(({ start }) => Date.parse(start));
        plot(pathChart, dates[0], dates.at(-1), first * step, last * step, ticks, labels, (x, y) => {
            const top = points.map(({ p75 }, index) => `${x(times[index])},${y(p75)}`);
            const bottom = points.map(({ p25 }, index) => `${x(times[index])},${y(p25)}`).reverse();
            const band = svg("polygon", { points: [...top, ...bottom].join(" "), fill: warm ? "#DBA786" : "#9AA2B2", opacity: .32 });
            const expected = trace(points.map((point, index) => [times[index], point.expected]), x, y, pathColor);
            const estimates = points.map(({ expected, p25, p75 }, index) => {
                const dot = svg("circle", { cx: x(times[index]), cy: y(expected), r: 3, fill: pathColor });
                dot.append(svg("title", {}, `${contracts[index].start} · ${number(expected)} · P25–P75: ${number(p25)}–${number(p75)}`));
                return dot;
            });
            return [band, expected, ...estimates];
        });
    }

    function showTracker(data) {
        let view = "path";
        const selected = () => data.contracts[quarter.selectedIndex];

        function renderChart(sources) {
            const contract = selected();
            if (view === "moves") drawMoves(contract, sources);
            if (view === "ranges") drawRanges(contract, sources);
            if (view === "path") drawPath(data.contracts, sources);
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
            }
            comparison.update({ contract, contracts: data.contracts }, renderChart);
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
        new ResizeObserver(comparison.render).observe(byId("content"));
    }

    async function loadTracker() {
        const data = await loadWidgetData("market-tracker.json", validSnapshot, archive,
            byId("status"), "Market probabilities could not be loaded.");
        if (data) showTracker(data);
    }

    loadTracker();
}
