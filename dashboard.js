"use strict";

const curvesByKey = {
    latest: { label: "Latest", color: "#2F467A", dash: "" },
    one_month: { label: "1 month ago", color: "#1B8B77", dash: "6 3" },
    four_months: { label: "4 months ago", color: "#F06A5A", dash: "3 3" },
    one_year: { label: "1 year ago", color: "#4DBBD5", dash: "8 3 2 3" },
};

const percent = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const isoDate = /^\d{4}-\d{2}-\d{2}$/;
const refreshTime = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const beijingTime = new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});

function svg(tag, attributes, label) {
    const element = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [name, value] of Object.entries(attributes)) {
        element.setAttribute(name, value);
    }
    if (label !== undefined) {
        element.textContent = label;
    }
    return element;
}

function lineStyle(style) {
    return { stroke: style.color, "stroke-width": 2.5, "stroke-dasharray": style.dash, "stroke-linecap": "round" };
}

function renderYieldLegend(legend, curves, styles) {
    for (const curve of curves) {
        const item = document.createElement("li");
        const swatch = svg("svg", { viewBox: "0 0 25 10", "aria-hidden": "true" });
        const style = styles[curve.key];
        swatch.append(svg("line", { x1: 2, x2: 23, y1: 5, y2: 5, ...lineStyle(style) }));
        const date = document.createElement("time");
        date.dateTime = curve.date;
        date.textContent = curve.date;
        item.append(swatch, style.label, date);
        legend.append(item);
    }
}

function createChartComparison() {
    const panels = [];
    let enabled = false;
    const redraw = () => panels.forEach((panel) => panel.render());

    return {
        addPanel() {
            const panel = {
                render() {
                    if (!panel.draw) return;
                    const sources = enabled ? panels.filter((other) => other.draw) : [panel];
                    panel.draw(sources.map((source) => source.data));
                },
            };
            panels.push(panel);
            return {
                update(data, draw) {
                    panel.data = data;
                    panel.draw = draw;
                    redraw();
                },
                render: panel.render,
            };
        },
        setEnabled(next) {
            enabled = next;
            redraw();
        },
    };
}

function chartDateTicks(dates, limit = 3) {
    const times = [...new Set(dates)].sort().map(Date.parse);
    if (times.length <= limit) return times;
    return Array.from({ length: limit }, (_, index) =>
        times[Math.round(index * (times.length - 1) / (limit - 1))]);
}

function drawYieldChart(chart, { tenors, curves }, styles, warm, values) {
    const width = Math.round(chart.getBoundingClientRect().width);
    if (!width) return;

    const compact = width < 550;
    const height = compact ? 258 : 315;
    const left = 44;
    const right = width - 18;
    const top = 14;
    const bottom = height - (compact ? 58 : 36);
    const smallest = Math.min(...values);
    const largest = Math.max(...values);
    const step = [0.05, 0.1, 0.2, 0.25, 0.5, 1, 2, 5, 10].find((size) => (largest - smallest) / size <= 5) ?? 20;
    const minimum = Math.floor((smallest - step * .1) / step);
    const maximum = Math.ceil((largest + step * .1) / step);
    const x = (index) => left + (right - left) * index / (tenors.length - 1);
    const y = (value) => bottom - (bottom - top) * (value / step - minimum) / (maximum - minimum);
    const labelStyle = { fill: warm ? "#715947" : "#525e72", "font-size": compact ? 9 : 11 };
    const elements = [];

    const tickStep = step / 2;
    const tickDecimals = Number.isInteger(tickStep * 100) ? 2 : 3;
    for (let tick = minimum * 2; tick <= maximum * 2; tick++) {
        const value = tick * tickStep;
        const row = y(value);
        elements.push(svg("line", { x1: left, x2: right, y1: row, y2: row, stroke: warm ? "#ebdbca" : "#e1e6ef" }));
        elements.push(svg("text", { x: left - 6, y: row + 3, "text-anchor": "end", ...labelStyle }, `${value.toFixed(tickDecimals)}%`));
    }

    tenors.forEach((tenor, index) => {
        const position = x(index);
        const baseline = bottom + (compact ? 13 : 18);
        const textPosition = compact
            ? { transform: `translate(${position + 2} ${baseline}) rotate(-55)`, "text-anchor": "end" }
            : { x: position, y: baseline, "text-anchor": "middle" };
        const label = tenor.replace(" Mo", "M").replace(" Yr", "Y");
        elements.push(svg("line", { x1: position, x2: position, y1: bottom, y2: bottom + 4, stroke: "#aab4c5" }));
        elements.push(svg("text", { ...textPosition, ...labelStyle }, label));
    });

    for (const curve of [...curves].reverse()) {
        const style = styles[curve.key];
        const points = curve.yields.map((value, index) => `${x(index)},${y(value)}`).join(" ");
        elements.push(svg("polyline", { points, fill: "none", "stroke-linejoin": "round", ...lineStyle(style) }));
        curve.yields.forEach((value, index) => {
            const point = svg("circle", { cx: x(index), cy: y(value), r: compact ? 2 : 2.6, fill: style.color });
            point.append(svg("title", {}, `${style.label} · ${tenors[index]} · ${percent.format(value)}%`));
            elements.push(point);
        });
    }

    chart.setAttribute("viewBox", `0 0 ${width} ${height}`);
    chart.setAttribute("height", height);
    chart.replaceChildren(...elements);
}

async function fetchSnapshot(url, validate) {
    const response = await fetch(url, { cache: "no-cache", signal: AbortSignal.timeout(6500) });
    if (!response.ok) throw new Error(`Snapshot HTTP ${response.status}`);
    const payload = await response.json();
    if (!validate(payload)) throw new Error("Invalid data snapshot");
    return payload;
}

async function repositorySnapshot(file, validate) {
    const fallback = fetchSnapshot(`./${file}`, validate).catch(() => null);
    try {
        const data = await fetchSnapshot(`https://raw.githubusercontent.com/disa-star/macro-monitor/main/${file}`, validate);
        return { data, bundled: false };
    } catch {
        return { data: await fallback, bundled: true };
    }
}

async function loadWidgetData(file, validate, archive, status, unavailable) {
    const result = archive === undefined ? await repositorySnapshot(file, validate)
        : { data: validate(archive) ? archive : null, bundled: false };
    if (!result.data) {
        status.textContent = unavailable;
        return null;
    }
    status.hidden = !result.bundled;
    if (result.bundled) status.textContent = "Showing the snapshot bundled with this page.";
    return result.data;
}

function validYieldSnapshot(payload) {
    return payload?.tenors?.length === 14 && payload.curves?.length === 4 &&
        payload.tenors.every((tenor) => typeof tenor === "string") &&
        payload.curves.every((curve, index) =>
            curve.key === Object.keys(curvesByKey)[index] && isoDate.test(curve.date) &&
            curve.yields?.length === 14 && curve.yields.every(Number.isFinite));
}

async function mountYield(find, archive, warm, comparison) {
    const data = await loadWidgetData("yield-curves.json", validYieldSnapshot, archive,
        find("status"), "Treasury yields could not be loaded.");
    if (!data) return;
    const previousColors = ["#8B4B30", "#52725E", "#BC6249", "#8A6A9B"];
    const styles = warm ? Object.fromEntries(Object.entries(curvesByKey).map(([key, style], index) =>
        [key, { ...style, color: previousColors[index] }])) : curvesByKey;
    const chart = find("curve-chart");
    renderYieldLegend(find("legend"), data.curves, styles);
    find("curve-content").hidden = false;
    const values = data.curves.flatMap((curve) => curve.yields);
    comparison.update(values, (sources) => drawYieldChart(chart, data, styles, warm, sources.flat()));
    new ResizeObserver(comparison.render).observe(chart.parentElement);
}
