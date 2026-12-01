(() => {
  const height = 709;
  const blue = "#006cb8";
  const gold = "#ffb800";
  const seam = "#703cb4";
  const ink = "#183243";
  const phi = (1 + Math.sqrt(5)) / 2;
  const tipStep = 360 / 5;
  const halfStep = tipStep / 2;
  const filletFraction = 1 / 16;
  const radians = angle => angle * Math.PI / 180;
  const degrees = angle => angle * 180 / Math.PI;
  const add = ([x, y], [dx, dy]) => [x + dx, y + dy];
  const subtract = ([x, y], [ox, oy]) => [x - ox, y - oy];
  const scale = ([x, y], factor) => [x * factor, y * factor];
  const dot = ([x, y], [u, v]) => x * u + y * v;
  const cross = ([x, y], [u, v]) => x * v - y * u;
  const unit = vector => scale(vector, 1 / Math.hypot(...vector));
  const normal = ([x, y]) => [-y, x];
  const number = value => String(Number(value.toFixed(4)));
  const xy = point => point.map(number).join(" ");
  const angleLabel = value => value.toFixed(2).replace("-", "−") + "°";
  const direction = (from, to) => {
    const [x, y] = subtract(to, from);
    return degrees(Math.atan2(y, x));
  };

  const outerRadius = height / (1 + phi / 2);
  const innerRadius = outerRadius / (2 * phi - 1);
  const center = [outerRadius * Math.cos(radians(halfStep / 2)), height - outerRadius];
  const width = center[0] * 2;
  const tipAngles = Array.from({ length: 5 }, (_, index) => -90 - halfStep + tipStep * index);
  const valleyAngles = tipAngles.map(angle => angle + halfStep);
  const tipNames = ["A", "B", "C", "D", "E"];
  const subscripts = ["₁", "₂", "₃", "₄", "₅"];

  function polar(radius, angle) {
    const rad = radians(angle);
    return add(center, scale([Math.cos(rad), Math.sin(rad)], radius));
  }

  const outerTips = tipAngles.map((angle, index) => ({
    name: tipNames[index], point: polar(outerRadius, angle),
  }));
  const innerTips = tipAngles.map((angle, index) => ({
    name: tipNames[index] + "′", point: polar(innerRadius, angle),
  }));
  const outerValleys = valleyAngles.map((angle, index) => ({
    name: "V" + subscripts[index], point: polar(outerRadius / 2, angle),
  }));
  const innerValleys = valleyAngles.map((angle, index) => ({
    name: "W" + subscripts[index], point: polar(innerRadius / 2, angle),
  }));

  function fillet(previous, valley, next) {
    const edge = subtract(valley.point, previous.point);
    const incoming = unit(edge);
    const outgoing = unit(subtract(next.point, valley.point));
    const turn = Math.atan2(cross(incoming, outgoing), dot(incoming, outgoing));
    const setback = Math.hypot(...edge) * filletFraction;
    const radius = setback / Math.tan(Math.abs(turn) / 2);
    const start = subtract(valley.point, scale(incoming, setback));
    const end = add(valley.point, scale(outgoing, setback));
    const circleCenter = add(start, scale(normal(incoming), Math.sign(turn) * radius));
    return { ...valley, start, end, circleCenter, incoming, outgoing, turn, setback, radius };
  }

  const rounded = innerValleys.map((valley, index) =>
    fillet(innerTips[index], valley, innerTips[(index + 1) % innerTips.length])
  );
  const [A, B, C, D, E] = outerTips;
  const [a, b, c, d, e] = innerTips;
  const [v1, v2, v3, v4, v5] = outerValleys;
  const [w1, w2, w3, w4, w5] = rounded;
  const s = { name: "S", point: v1.point };
  const t = { name: "T", point: v3.point };
  const blueRoute = [a, w1, b, w2, c, w3, d, t, C, v2, B, s];
  const goldRoute = [d, w4, e, w5, a, s, A, v5, E, v4, D, t];
  const outside = [A, s, B, v2, C, t, D, v4, E, v5];
  const inside = [a, w1, b, w2, c, w3, d, w4, e, w5];

  function arc(corner) {
    const sweep = corner.turn > 0 ? 1 : 0;
    const radius = number(corner.radius);
    return `A ${radius} ${radius} 0 0 ${sweep} ${xy(corner.end)}`;
  }

  function path(route) {
    const [start, ...rest] = route;
    const commands = rest.map(vertex => vertex.start
      ? `L ${xy(vertex.start)} ${arc(vertex)}`
      : `L ${xy(vertex.point)}`
    );
    return [`M ${xy(start.point)}`, ...commands, "Z"].join(" ");
  }

  const artwork = `<path fill="${blue}" d="${path(blueRoute)}"/>
<path fill="${gold}" d="${path(goldRoute)}"/>`;

  function svg(viewBox, label, body, className = "") {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox.map(number).join(" ")}" class="${className}" role="img">
  <title>${label}</title>
  ${body}
</svg>`;
  }

  const logo = svg([0, 0, width, height], "Liaoran Logo", artwork, "clean-logo");

  if (typeof document === "undefined") {
    process.stdout.write(logo + "\n");
    return;
  }

  function circle([x, y], radius, attrs) {
    return `<circle cx="${number(x)}" cy="${number(y)}" r="${radius}" ${attrs}/>`;
  }

  function line([x1, y1], [x2, y2], attrs = "") {
    return `<line x1="${number(x1)}" y1="${number(y1)}" x2="${number(x2)}" y2="${number(y2)}" ${attrs}/>`;
  }

  function label([x, y], name, size, color) {
    return `<text x="${number(x)}" y="${number(y)}" text-anchor="middle" dominant-baseline="middle"
  font-size="${size}" stroke-width="${size * 0.24}" fill="${color}">${name}</text>`;
  }

  function mark(vertex, offset, color = ink, size = 17) {
    return circle(vertex.point, size / 4, `fill="${color}" stroke="white" stroke-width="${size / 10}"`)
      + label(add(vertex.point, offset), vertex.name, size, color);
  }

  function constructionSvg() {
    const rays = [...outerTips, ...outerValleys].map(node =>
      line(center, node.point, 'stroke="#afc2cc" stroke-width="1.6" stroke-dasharray="6 5"')
    ).join("");
    const outerLabels = outerTips.map(node =>
      mark(node, scale(unit(subtract(node.point, center)), 26))
    ).join("");
    const innerLabels = innerTips.map(node =>
      mark(node, scale(unit(subtract(node.point, center)), -20), ink, 16)
    ).join("");
    const valleyLabels = innerValleys.map(node => mark(node,
      scale(unit(subtract(node.point, center)), -19), "#4b6472", 14
    )).join("");
    const guides = 'fill="none" stroke="#b5c7cf" stroke-width="1.6" stroke-dasharray="5 6"';
    const seams = `stroke="${seam}" stroke-width="4.5" stroke-linecap="round"`;
    return svg([-58, -100, width + 116, height + 148], "Concentric stars, radial guides, and color joins", `
<g opacity=".24">${artwork}</g>
${circle(center, outerRadius, guides)}
${circle(center, innerRadius, guides)}
${rays}
${line(B.point, a.point, 'stroke="#8a71a7" stroke-width="2" stroke-dasharray="5 5"')}
${line(d.point, C.point, 'stroke="#8a71a7" stroke-width="2" stroke-dasharray="5 5"')}
${line(s.point, a.point, seams)}
${line(d.point, t.point, seams)}
${outerLabels}
${innerLabels}
${valleyLabels}
${mark(v2, [18, 14], "#4b6472", 14)}
${mark(v4, [-19, 16], "#4b6472", 14)}
${mark(v5, [-20, 13], "#4b6472", 14)}
${mark(s, [0, -17], seam)}
${mark(t, [16, 15], seam)}
${mark({ name: "O", point: center }, [0, 21])}`, "construction-drawing");
  }

  function ratioSvg() {
    const top = [center[0], B.point[1]];
    const innerProjection = [center[0], a.point[1]];
    const guide = 'stroke="#9bb1be" stroke-width="1.3" stroke-dasharray="4 4"';
    const side = 'stroke="#006cb8" stroke-width="2"';
    const outerMiddle = scale(add(center, B.point), 0.5);
    const innerMiddle = scale(add(center, a.point), 0.5);
    const axisMiddle = scale(add(center, s.point), 0.5);
    const angleRadius = 58;
    const leftAngle = polar(angleRadius, tipAngles[0]);
    const axisAngle = polar(angleRadius, valleyAngles[0]);
    const rightAngle = polar(angleRadius, tipAngles[1]);
    return svg([a.point[0] - 56, -46, B.point[0] - a.point[0] + 102, center[1] + 93],
      "Projections of B and A′ onto the axis through the outer valley S", `
${line(top, B.point, guide)}
${line(innerProjection, a.point, guide)}
${line(center, top, guide)}
${line(center, B.point, side)}
${line(center, a.point, side)}
${line(B.point, a.point, 'stroke="#703cb4" stroke-width="3"')}
<path d="M ${xy(leftAngle)} A ${angleRadius} ${angleRadius} 0 0 1 ${xy(axisAngle)}
  A ${angleRadius} ${angleRadius} 0 0 1 ${xy(rightAngle)}" fill="none" stroke="#9bb1be" stroke-width="1.2"/>
${label(polar(78, tipAngles[0] + halfStep / 2), halfStep + "°", 13, "#4b6472")}
${label(polar(78, tipAngles[1] - halfStep / 2), halfStep + "°", 13, "#4b6472")}
${label(add(outerMiddle, [16, 11]), "R", 17, blue)}
${label(add(innerMiddle, [-15, 8]), "r", 17, blue)}
${label(add(axisMiddle, [23, 0]), "R/2", 15, seam)}
${mark(B, [11, -14], blue, 16)}
${mark(a, [-17, 1], blue, 16)}
${mark(s, [14, -14], seam, 16)}
${mark({ name: "O", point: center }, [0, 17], ink, 16)}`);
  }

  function roundSvg() {
    const corner = rounded[0];
    const { point, incoming, outgoing, start, end, circleCenter, turn, radius } = corner;
    const left = subtract(point, scale(incoming, 69));
    const right = add(point, scale(outgoing, 69));
    const angleRadius = 30;
    const angleStart = subtract(point, scale(incoming, angleRadius));
    const angleEnd = add(point, scale(outgoing, angleRadius));
    const smallAngle = 180 - Math.abs(degrees(turn));
    const radiusLine = 'stroke="#703cb4" stroke-width=".6" stroke-dasharray="1.2 1.1"';
    return svg([point[0] - 77, point[1] - 62, 154, 106], "Valley W₁ with tangent points P and Q and circle center K", `
${circle(circleCenter, radius, 'fill="#f2edf9" stroke="#aa91c9" stroke-width=".6" stroke-dasharray="1.3 1.3"')}
<path d="M ${xy(left)} L ${xy(point)} L ${xy(right)}" fill="none" stroke="#9aadb8" stroke-width=".7" stroke-dasharray="2 1.8"/>
<path d="M ${xy(angleStart)} A ${angleRadius} ${angleRadius} 0 0 1 ${xy(angleEnd)}"
  fill="none" stroke="#8298a7" stroke-width=".6"/>
${label(add(point, [0, -angleRadius - 6]), angleLabel(smallAngle), 4.8, "#4b6472")}
<path d="M ${xy(left)} L ${xy(start)} ${arc(corner)} L ${xy(right)}"
  fill="none" stroke="${blue}" stroke-width="1.4" stroke-linecap="round"/>
${line(circleCenter, start, radiusLine)}
${line(circleCenter, end, radiusLine)}
${mark({ name: "P", point: start }, [-6, 5], blue, 5)}
${mark({ name: "Q", point: end }, [6, 5], blue, 5)}
${mark({ name: "K", point: circleCenter }, [0, -5], seam, 5)}
${mark(corner, [0, 9], "#4b6472", 5)}`);
  }

  function rayRows() {
    return tipAngles.map((angle, index) => `<tr>
      <th scope="row">${outerTips[index].name} / ${innerTips[index].name}</th>
      <td>${angle}°</td>
      <td>${outerValleys[index].name} / ${innerValleys[index].name}</td>
      <td>${valleyAngles[index]}°</td>
    </tr>`).join("");
  }

  function edgeRows() {
    return outside.map((from, index) => {
      const next = (index + 1) % outside.length;
      return `<tr>
        <th scope="row">${from.name} → ${outside[next].name}</th>
        <td>${angleLabel(direction(from.point, outside[next].point))}</td>
        <td>${inside[index].name} → ${inside[next].name}</td>
        <td>${angleLabel(direction(inside[index].point, inside[next].point))}</td>
      </tr>`;
    }).join("");
  }

  const get = id => document.getElementById(id);
  get("outer-radius").textContent = outerRadius.toFixed(2);
  get("inner-radius").textContent = innerRadius.toFixed(2);
  get("ratio-percent").textContent = (100 * innerRadius / outerRadius).toFixed(2) + "%";
  get("top-seam-angle").textContent = angleLabel(direction(s.point, a.point));
  get("lower-seam-angle").textContent = angleLabel(direction(d.point, t.point));
  get("ray-angles").innerHTML = rayRows();
  get("edge-angles").innerHTML = edgeRows();
  const closedRoute = route => [...route, route[0]].map(node => node.name).join(" → ");
  get("blue-route").textContent = closedRoute(blueRoute);
  get("gold-route").textContent = closedRoute(goldRoute);
  const arcAngle = Math.abs(degrees(w1.turn));
  const tip = degrees(Math.acos(dot(unit(subtract(w5.point, a.point)), unit(subtract(w1.point, a.point)))));
  get("tip-angle").textContent = angleLabel(tip);
  get("valley-angle").textContent = angleLabel(180 - arcAngle);
  get("arc-angle").textContent = angleLabel(arcAngle);
  get("corner-radius").textContent = w1.radius.toFixed(2);
  get("tangent-distance").textContent = w1.setback.toFixed(2);

  const views = { logo, construction: constructionSvg(), ratio: ratioSvg(), round: roundSvg() };
  const buttons = document.querySelectorAll("[data-view]");
  const panels = document.querySelectorAll("[data-panel]");
  function show(view) {
    get("drawing").innerHTML = views[view];
    buttons.forEach(button => button.setAttribute("aria-pressed", String(button.dataset.view === view)));
    panels.forEach(panel => { panel.hidden = panel.dataset.panel !== view; });
  }
  buttons.forEach(button => button.addEventListener("click", () => show(button.dataset.view)));
  get("download").addEventListener("click", () => {
    const link = document.createElement("a");
    link.href = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(logo);
    link.download = "liaoran-logo.svg";
    link.click();
  });
  show("construction");
})();
