"use strict";

// Draw a single A4 page and add PDF link annotations over the two QR cards.
function makeKlaverjasPdf({title, date, players, teams, scoreRows, legend, links}) {
  const width = 595.28;
  const height = 841.89;
  const scale = 3;
  const left = 36;
  const right = width - left;
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(width * scale);
  canvas.height = Math.ceil(height * scale);
  const ctx = canvas.getContext("2d");
  ctx.scale(scale, scale);
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, width + 1, height + 1);
  ctx.fillStyle = "#111";
  ctx.textBaseline = "alphabetic";

  function text(value, x, y, {size = 10, bold = false, align = "left", maxWidth = right - left} = {}) {
    ctx.font = (bold ? "700 " : "400 ") + size + "px sans-serif";
    ctx.textAlign = align;
    ctx.fillText(value, x, y, maxWidth);
  }

  function line(y, strong = false) {
    ctx.strokeStyle = strong ? "#111" : "#aaa";
    ctx.lineWidth = strong ? 1 : .45;
    ctx.beginPath();
    ctx.moveTo(left, y);
    ctx.lineTo(right, y);
    ctx.stroke();
  }

  text(title, width / 2, 48, {size: 17, bold: true, align: "center"});
  const summaryColumns = [left + 5, left + 207, right - 5];
  const summaryRows = [["Naam", "Team", "Punten"], ...players.map(({player, team, score}) => [player, team, score])];
  summaryRows.forEach((row, index) => {
    const y = 76 + 19 * index;
    row.forEach((value, column) => text(value, summaryColumns[column], y, {
      bold: index === 0, align: column === 2 ? "right" : "left", maxWidth: column === 2 ? 80 : 194
    }));
    line(y + 5, index === 0 || index === 2);
  });
  text(date, left, 177, {size: 10});
  let bottom = 195;

  if (scoreRows.length) {
    text("Compleet overzicht", width / 2, 205, {size: 13, bold: true, align: "center"});
    const columns = [left + 31, left + 115, left + 222, left + 335, left + 455];
    teams.forEach((team, index) => {
      const start = index * 2 + 1;
      text(team, (columns[start] + columns[start + 1]) / 2, 225, {bold: true, align: "center", maxWidth: 200});
    });
    const rowHeight = Math.min(20, 424 / scoreRows.length);
    const size = Math.min(10, rowHeight * .73);
    scoreRows.forEach((row, index) => {
      const y = 240 + index * rowHeight;
      row.forEach((value, column) => text(value.replaceAll("⁄", "/"), columns[column], y, {
        size, align: "center", maxWidth: column === 0 ? 59 : 100,
        bold: index === 0 || index === scoreRows.length - 1
      }));
      line(y + rowHeight * .25, index === 0 || index === scoreRows.length - 4);
    });
    bottom = 240 + scoreRows.length * rowHeight;
    text(legend, width / 2, bottom + 2, {size: 8, align: "center"});
    bottom += 19;
  }

  const linkRects = links.map(({url, label, image}, index) => {
    const center = width * (index ? .72 : .28);
    const side = 83;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(image, center - side / 2, bottom, side, side);
    ctx.imageSmoothingEnabled = true;
    text(label, center, bottom + 96, {size: 9, bold: true, align: "center"});
    text(url, center, bottom + 109, {size: 7.5, align: "center", maxWidth: 225});
    return {url, rect: [center - 112.5, height - bottom - 114, center + 112.5, height - bottom]};
  });

  const encoder = new TextEncoder();
  const bytes = value => encoder.encode(value);
  const jpeg = Uint8Array.from(atob(canvas.toDataURL("image/jpeg", .95).split(",")[1]), char => char.charCodeAt(0));
  const stream = "q\n" + width + " 0 0 " + height + " 0 0 cm\n/Report Do\nQ\n";
  const literal = value => value.replace(/[()\\]/g, "\\$&");
  const objects = [
    [bytes("<< /Type /Catalog /Pages 2 0 R >>")],
    [bytes("<< /Type /Pages /Kids [3 0 R] /Count 1 >>")],
    [bytes("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 " + width + " " + height +
      "] /Resources << /XObject << /Report 4 0 R >> >> /Contents 5 0 R /Annots [6 0 R 7 0 R] >>")],
    [bytes("<< /Type /XObject /Subtype /Image /Width " + canvas.width + " /Height " + canvas.height +
      " /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length " + jpeg.length + " >>\nstream\n"),
      jpeg, bytes("\nendstream")],
    [bytes("<< /Length " + bytes(stream).length + " >>\nstream\n" + stream + "endstream")],
    ...linkRects.map(({url, rect}) => [bytes("<< /Type /Annot /Subtype /Link /Rect [" + rect.join(" ") +
      "] /Border [0 0 0] /A << /S /URI /URI (" + literal(url) + ") >> >>")])
  ];
  const chunks = [bytes("%PDF-1.4\n"), Uint8Array.of(37, 226, 227, 207, 211, 10)];
  let offset = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const offsets = ["0000000000 65535 f \n"];
  objects.forEach((object, i) => {
    offsets.push(String(offset).padStart(10, "0") + " 00000 n \n");
    const parts = [bytes((i + 1) + " 0 obj\n"), ...object, bytes("\nendobj\n")];
    chunks.push(...parts);
    for (const part of parts) offset += part.length;
  });
  chunks.push(bytes("xref\n0 " + offsets.length + "\n" + offsets.join("") + "trailer\n<< /Size " +
    offsets.length + " /Root 1 0 R >>\nstartxref\n" + offset + "\n%%EOF\n"));
  return new Blob(chunks, {type: "application/pdf"});
}
