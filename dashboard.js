"use strict";

const curvesByKey = {
    latest: { label: "Latest", color: "#2F467A", dash: "" },
    one_month: { label: "1 month ago", color: "#1B8B77", dash: "6 3" },
    four_months: { label: "4 months ago", color: "#F06A5A", dash: "3 3" },
    one_year: { label: "1 year ago", color: "#4DBBD5", dash: "8 3 2 3" },
};

const chart = document.getElementById("curve-chart");
const status = document.getElementById("status");
const curveContent = document.getElementById("curve-content");
const percent = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const isoDate = /^\d{4}-\d{2}-\d{2}$/;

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

function renderLegend(curves) {
    const legend = document.getElementById("legend");
    for (const curve of curves) {
        const item = document.createElement("li");
        const swatch = svg("svg", { viewBox: "0 0 25 10", "aria-hidden": "true" });
        const style = curvesByKey[curve.key];
        swatch.append(svg("line", { x1: 2, x2: 23, y1: 5, y2: 5, ...lineStyle(style) }));
        const date = document.createElement("time");
        date.dateTime = curve.date;
        date.textContent = curve.date;
        item.append(swatch, style.label, date);
        legend.append(item);
    }
}

function drawChart({ tenors, curves }) {
    const width = Math.round(chart.getBoundingClientRect().width);
    if (!width) return;

    const compact = width < 550;
    const height = compact ? 258 : 315;
    const left = 44;
    const right = width - 18;
    const top = 14;
    const bottom = height - (compact ? 58 : 36);
    const values = curves.flatMap((curve) => curve.yields);
    const smallest = Math.min(...values);
    const largest = Math.max(...values);
    const step = [0.05, 0.1, 0.2, 0.25, 0.5, 1, 2, 5, 10].find((size) => (largest - smallest) / size <= 5) ?? 20;
    const minimum = Math.floor((smallest - step * .1) / step);
    const maximum = Math.ceil((largest + step * .1) / step);
    const x = (index) => left + (right - left) * index / (tenors.length - 1);
    const y = (value) => bottom - (bottom - top) * (value / step - minimum) / (maximum - minimum);
    const labelStyle = { fill: "#525e72", "font-size": compact ? 9 : 11 };
    const elements = [];

    const tickStep = step / 2;
    const tickDecimals = Number.isInteger(tickStep * 100) ? 2 : 3;
    for (let tick = minimum * 2; tick <= maximum * 2; tick++) {
        const value = tick * tickStep;
        const row = y(value);
        elements.push(svg("line", { x1: left, x2: right, y1: row, y2: row, stroke: "#e1e6ef" }));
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
        const style = curvesByKey[curve.key];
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

function validYieldSnapshot(payload) {
    return payload.tenors?.length === 14 && payload.curves?.length === 4 &&
        payload.tenors.every((tenor) => typeof tenor === "string") &&
        payload.curves.every((curve, index) =>
            curve.key === Object.keys(curvesByKey)[index] && isoDate.test(curve.date) &&
            curve.yields?.length === 14 && curve.yields.every(Number.isFinite));
}

async function showDashboard() {
    const liveUrl = "https://raw.githubusercontent.com/disa-star/macro-monitor/main/yield-curves.json";
    const fallback = fetchSnapshot("./yield-curves.json", validYieldSnapshot).catch(() => null);
    let data;
    try {
        data = await fetchSnapshot(liveUrl, validYieldSnapshot);
    } catch {
        data = await fallback;
        if (!data) {
            status.textContent = "Treasury yields could not be loaded. Reload to try again.";
            return;
        }
        status.textContent = "Showing the snapshot bundled with this page.";
    }
    renderLegend(data.curves);
    curveContent.hidden = false;
    status.hidden = !status.textContent.startsWith("Showing");
    drawChart(data);
    new ResizeObserver(() => drawChart(data)).observe(chart.parentElement);
}

async function showLastUpdate() {
    const element = document.getElementById("dashboard-updated");
    const valid = (data) => typeof data.updated_at === "string" &&
        /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(data.updated_at) && Number.isFinite(Date.parse(data.updated_at));
    const fallback = fetchSnapshot("./dashboard-update.json", valid).catch(() => null);
    const latest = await fetchSnapshot("https://raw.githubusercontent.com/disa-star/macro-monitor/main/dashboard-update.json", valid)
        .catch(() => fallback);
    if (!latest) {
        element.textContent = "暂不可用";
        return;
    }
    const formatter = new Intl.DateTimeFormat("zh-CN", {
        timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit",
        hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
    });
    element.dateTime = latest.updated_at;
    element.textContent = formatter.format(new Date(latest.updated_at));
}

showDashboard();
showLastUpdate();
