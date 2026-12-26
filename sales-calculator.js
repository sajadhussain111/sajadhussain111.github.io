(function () {
  const r2 = x => Math.round((x + Number.EPSILON) * 100) / 100;

  // Reads one GSTR-2A CSV; rows with rate "-" are invoice subtotals and are skipped.
  function parse2A(text) {
    const split = l => l.split(l.includes('","') ? /,(?=")/ : ",").map(v => v.replace(/"/g, "").trim());
    const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/).filter(l => l.trim());
    const h = lines.findIndex(l => l.includes("Rate (%)") && l.includes("Taxable Value"));
    if (h < 0) return null;
    const head = split(lines[h]), col = n => head.findIndex(x => x.startsWith(n));
    const c = { gst: col("GSTIN of supplier"), no: col("Invoice number"), date: col("Invoice Date"), rcm: col("Supply Attract"), rate: col("Rate"),
      tv: col("Taxable Value"), i: col("Integrated"), c: col("Central"), s: col("State"), b: col("GSTR-3B") };
    return lines.slice(h + 1).map(split).map(f => {
      const n = k => parseFloat(f[c[k]]) || 0;
      return { date: f[c.date], key: [f[c.gst], f[c.no], f[c.date], f[c.rate]].join("|"), rate: parseFloat(f[c.rate]), rcm: f[c.rcm] === "Y",
        tv: n("tv"), i: n("i"), c: n("c"), s: n("s"), unfiled: f[c.b] === "N" };
    }).filter(r => !isNaN(r.rate) && !r.rcm);
  }
  if (typeof document === "undefined") { module.exports = parse2A; return; }

  const field = (id, label) => `<div><label>${label}</label><input type="number" id="${id}" min="0" step="0.01"></div>`;
  document.querySelector("main").insertAdjacentHTML("afterbegin", `
  <div class="card"><div class="card-header"><h2>Sales calculator (GSTR-2A)</h2></div><div class="card-body">
    <label>2A CSV files (one month, or all three of a quarter)</label><input type="file" id="scFiles" accept=".csv" multiple>
    <div class="grid-2" style="margin-top:12px">${field("scSales", "Actual total sales, incl. tax and exempt (₹)")}${field("scExempt", "Of which actual exempt sales (₹)")}</div>
    <p class="field-note">Include cash and other receipts from sales. Leave out loans, transfers and other non-sale deposits.</p>
    <div style="margin-top:12px"><label>Take this period's ITC from</label><select id="scSrc"><option value="2a">GSTR-2A (uploaded files)</option><option value="2b" disabled>GSTR-2B (enter totals)</option></select></div>
    <p class="field-note" id="scWhen">Upload your files to see whether 2B is due.</p>
    <div class="grid-3" style="margin-top:12px">${field("scC", "Dashboard CGST balance (₹)")}${field("scS", "Dashboard SGST balance (₹)")}${field("scI", "Dashboard IGST balance (₹)")}</div>
    <p class="field-note">Dashboard balance must not already include this period's ITC.</p>
    <div class="grid-3" id="sc2b" style="display:none;margin-top:12px">${field("scBC", "2B CGST available (₹)")}${field("scBS", "2B SGST available (₹)")}${field("scBI", "2B IGST available (₹)")}</div>
    <div id="scMix"></div><div id="scOut" style="margin-top:12px"></div>
    <button type="button" class="map-apply-btn" id="scCalc">Calculate and fill Step 2</button>
  </div></div>`);

  const $ = id => document.getElementById(id), val = id => parseFloat($(id).value) || 0;
  let data = null, months = [];
  const say = h => { $("scOut").innerHTML = h; };

  const src = () => { $("sc2b").style.display = $("scSrc").value === "2b" ? "" : "none"; say(""); };
  $("scSrc").onchange = src;
  // 2B for a period is generated on the 14th of the following month.
  function checkDue(latest) {
    const opt = $("scSrc").options[1];
    let due = null;
    if (latest) due = new Date(latest.y, latest.m, 14);
    const open = !!due && new Date() >= due;
    opt.disabled = !open;
    $("scSrc").value = open ? "2b" : "2a";
    ["scBC", "scBS", "scBI"].forEach(id => { $(id).value = ""; });
    $("scWhen").textContent = !due ? "Upload your files to see whether 2B is due." :
      (open ? "2B is due since " : "2B is not due until ") + due.toLocaleDateString("en-IN") + ".";
    src();
  }

  $("scFiles").onchange = async e => {
    data = null; $("scMix").innerHTML = ""; checkDue(null);
    let latest = null;
    months = [];
    const seen = new Set(), by = {}, itc = { i: 0, c: 0, s: 0 };
    let unfiled = 0;
    for (const file of e.target.files) {
      const rows = parse2A(await file.text());
      if (!rows) return say(`<div class="alert error">${file.name.replace(/</g, "&lt;")} isn't a 2A invoice CSV.</div>`);
      rows.forEach(r => {
        const [, m, y] = r.date.split(/[-\/]/).map(Number);
        if (m && y && (!latest || y * 12 + m > latest.y * 12 + latest.m)) latest = { y, m };
      });
      // each file's period is the month of its newest invoice; older late invoices don't move it
      const own = rows.map(r => r.date.split(/[-\/]/).map(Number)).filter(d => d[1] && d[2]).map(d => d[2] * 12 + d[1] - 1);
      if (own.length) months.push(Math.max(...own));
      rows.filter(r => !seen.has(r.key)).forEach(r => {
        by[r.rate] = (by[r.rate] || 0) + r.tv + r.i + r.c + r.s;
        itc.i += r.i; itc.c += r.c; itc.s += r.s;
        if (r.unfiled) unfiled += r.i + r.c + r.s;
      });
      rows.forEach(r => seen.add(r.key));
    }
    const rates = Object.keys(by).map(Number).filter(r => r > 0).sort((a, b) => a - b);
    const total = rates.reduce((a, r) => a + by[r], 0);
    if (!total) return say(`<div class="alert error">No taxable purchase lines found.</div>`);
    data = { rates, itc, unfiled };
    checkDue(latest);
    $("scMix").innerHTML = `<p class="field-note">Share of taxable sales by rate, estimated from purchases. Change it if your sales records differ.</p><div class="grid-5">` +
      rates.map(r => `<div><label>${r}% share</label><input type="number" class="sc-mix" data-rate="${r}" value="${(by[r] / total * 100).toFixed(2)}"></div>`).join("") + `</div>`;
  };

  function computeRows(sales, exempt, mix, W) {
    let taxable = 0, half = 0;
    const rows = mix.map(m => {
      const inc = (sales - exempt) * m.w / W, tv = r2(inc / (1 + m.rate / 100)), h = r2(tv * m.rate / 200);
      taxable += tv; half += h;
      return { rate: m.rate, tv, h };
    });
    return { rows, taxable, half };
  }

  function fillStep2(rows, exempt) {
    if (MONTHLY_MODE) { $("monthlyToggle").checked = false; toggleMonthly(); }
    if (SCHEDULE_MODE) { $("scheduleModeToggle").checked = false; toggleScheduleMode(); }
    setGenMode("rate");
    ["t0", "t5", "t18", "t28", "t40"].forEach(id => { $(id).value = ""; });
    $("extraRatesContainer").innerHTML = ""; pruneExtraSection();
    if (exempt) $("t0").value = r2(exempt);
    rows.filter(x => x.tv > 0).forEach(x => {
      if ([5, 18, 28, 40].includes(x.rate)) $("t" + x.rate).value = x.tv;
      else { addCustomRate(x.rate); const row = $("extraRatesContainer").lastElementChild; row.querySelector(".extra-val-input").value = x.tv; }
    });
    syncInvoiceCountRows();
    if (months.length) {
      const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      const a = Math.min(...months), b = Math.max(...months);
      $("startDate").value = iso(new Date(Math.floor(a / 12), a % 12, 1));
      $("endDate").value = iso(new Date(Math.floor(b / 12), b % 12 + 1, 0));
    }
  }

  function resultTable(rows, exempt, taxable, half) {
    return `<table><thead><tr><th>Rate</th><th>Taxable</th><th>CGST</th><th>SGST</th><th>Incl. tax</th></tr></thead><tbody>` +
      rows.map(x => `<tr><td>${x.rate}%</td><td>${fmtNum(x.tv)}</td><td>${fmtNum(x.h)}</td><td>${fmtNum(x.h)}</td><td>${fmtNum(x.tv + 2 * x.h)}</td></tr>`).join("") +
      `<tr><td>Exempt</td><td>${fmtNum(exempt)}</td><td>0.00</td><td>0.00</td><td>${fmtNum(exempt)}</td></tr>` +
      `<tr><td>Total</td><td>${fmtNum(taxable + exempt)}</td><td>${fmtNum(half)}</td><td>${fmtNum(half)}</td><td>${fmtNum(taxable + exempt + 2 * half)}</td></tr></tbody></table>`;
  }

  function creditMsg(use2b, c, s, i, cash, left) {
    return `<div class="alert info" style="margin:10px 0">Credit available (${use2b ? "2B" : "2A"} + dashboard): CGST ₹${fmtNum(c)}, SGST ₹${fmtNum(s)}, IGST ₹${fmtNum(i)}. Tax payable in cash: ₹${fmtNum(cash)}. Credit carried forward: ₹${fmtNum(left)}.</div>`;
  }

  function unfiledMsg(use2b) {
    return (data.unfiled && !use2b ? `<div class="alert error">₹${fmtNum(data.unfiled)} of credit is from suppliers who haven't filed GSTR-3B. Check it against GSTR-2B.</div>` : "");
  }

  $("scCalc").onclick = () => {
    const sales = val("scSales"), exempt = val("scExempt");
    if (!data) return say(`<div class="alert error">Choose your 2A CSV files first.</div>`);
    if (sales <= 0 || exempt < 0 || exempt > sales) return say(`<div class="alert error">Enter total sales, with exempt sales no larger than the total.</div>`);
    const mix = [...document.querySelectorAll(".sc-mix")].map(el => ({ rate: +el.dataset.rate, w: parseFloat(el.value) || 0 }));
    const W = mix.reduce((a, m) => a + m.w, 0);
    if ($("scSrc").value === "2b" && !["scBC", "scBS", "scBI"].some(id => $(id).value !== "")) return say(`<div class="alert error">Enter the ITC available in 2B.</div>`);
    if (W <= 0) return say(`<div class="alert error">Rate shares must add up to more than zero.</div>`);

    const { rows, taxable, half } = computeRows(sales, exempt, mix, W);
    const use2b = $("scSrc").value === "2b";
    const cur = use2b ? { c: val("scBC"), s: val("scBS"), i: val("scBI") } : data.itc;
    const c = cur.c + val("scC"), s = cur.s + val("scS"), i = cur.i + val("scI");
    const cash = r2(Math.max(0, Math.max(0, half - c) + Math.max(0, half - s) - i));
    const left = r2(c + s + i - (2 * half - cash));

    // When credit covers the tax, fill Step 2 immediately (unchanged behaviour)
    if (cash <= 0) {
      fillStep2(rows, exempt);
      say(resultTable(rows, exempt, taxable, half) + creditMsg(use2b, c, s, i, cash, left) + unfiledMsg(use2b));
      return;
    }

    // Credit is short — show summary and let the user choose how to proceed
    const availTax = r2(c + s + i);

    let choiceHtml = resultTable(rows, exempt, taxable, half) +
      creditMsg(use2b, c, s, i, cash, left) +
      `<div class="alert error" style="margin-bottom:10px">Credit is short by ₹${fmtNum(cash)}. Choose how to proceed:</div>` +
      `<div style="display:flex;flex-wrap:wrap;gap:8px;margin-bottom:12px">` +
      `<button type="button" class="map-apply-btn" id="scOptCash">Pay ₹${fmtNum(cash)} in cash</button>` +
      `<button type="button" class="map-apply-btn" id="scOptReduce">Reduce sales so tax fits credit</button>` +
      (exempt > 0 ? `<button type="button" class="map-apply-btn" id="scOptExempt">Move shortfall into exempt sales</button>` : "") +
      `</div>` +
      unfiledMsg(use2b);

    say(choiceHtml);

    // Option 1: Pay cash — keep original numbers and fill Step 2
    $("scOptCash").onclick = () => {
      fillStep2(rows, exempt);
      say(resultTable(rows, exempt, taxable, half) + creditMsg(use2b, c, s, i, cash, left) +
        `<div class="alert error" style="margin-bottom:10px">Credit is short. Pay ₹${fmtNum(cash)} in cash for these sales.</div>` +
        unfiledMsg(use2b));
    };

    // Option 2: Reduce total sales so that tax liability is fully covered by credit
    $("scOptReduce").onclick = () => {
      const targetHalf = r2(availTax / 2);
      if (targetHalf <= 0 || half <= 0) {
        const newSales = r2(exempt);
        $("scSales").value = newSales;
        const { rows: r2rows, taxable: t2, half: h2 } = computeRows(newSales, exempt, mix, W);
        const cash2 = 0, left2 = r2(c + s + i);
        fillStep2(r2rows, exempt);
        say(resultTable(r2rows, exempt, t2, h2) + creditMsg(use2b, c, s, i, cash2, left2) +
          `<div class="alert info" style="margin-bottom:10px">Sales reduced to ₹${fmtNum(newSales)} so that no cash tax is payable. Original sales were ₹${fmtNum(sales)}.</div>` +
          unfiledMsg(use2b));
        return;
      }
      const scale = Math.min(1, targetHalf / half);
      const newTaxableIncl = r2((sales - exempt) * scale);
      const newSales = r2(exempt + newTaxableIncl);
      $("scSales").value = newSales;
      const { rows: r2rows, taxable: t2, half: h2 } = computeRows(newSales, exempt, mix, W);
      const cash2 = r2(Math.max(0, Math.max(0, h2 - c) + Math.max(0, h2 - s) - i));
      const left2 = r2(c + s + i - (2 * h2 - cash2));
      fillStep2(r2rows, exempt);
      say(resultTable(r2rows, exempt, t2, h2) + creditMsg(use2b, c, s, i, cash2, left2) +
        `<div class="alert info" style="margin-bottom:10px">Sales reduced from ₹${fmtNum(sales)} to ₹${fmtNum(newSales)} so tax fits available credit. Cash tax now ₹${fmtNum(cash2)}.</div>` +
        unfiledMsg(use2b));
    };

    // Option 3: Keep total sales the same, move enough taxable into exempt (only if exempt already provided)
    const optExemptBtn = $("scOptExempt");
    if (optExemptBtn) {
      optExemptBtn.onclick = () => {
        const targetHalf = r2(availTax / 2);
        let newExempt, newTaxableIncl;
        if (targetHalf <= 0 || half <= 0) {
          newExempt = r2(sales);
          newTaxableIncl = 0;
        } else {
          const scale = Math.min(1, targetHalf / half);
          newTaxableIncl = r2((sales - exempt) * scale);
          newExempt = r2(sales - newTaxableIncl);
        }
        $("scExempt").value = newExempt;
        const { rows: r3rows, taxable: t3, half: h3 } = computeRows(sales, newExempt, mix, W);
        const cash3 = r2(Math.max(0, Math.max(0, h3 - c) + Math.max(0, h3 - s) - i));
        const left3 = r2(c + s + i - (2 * h3 - cash3));
        fillStep2(r3rows, newExempt);
        say(resultTable(r3rows, newExempt, t3, h3) + creditMsg(use2b, c, s, i, cash3, left3) +
          `<div class="alert info" style="margin-bottom:10px">₹${fmtNum(newExempt - exempt)} moved from taxable to exempt sales (exempt now ₹${fmtNum(newExempt)}). Total sales unchanged at ₹${fmtNum(sales)}. Cash tax now ₹${fmtNum(cash3)}.</div>` +
          unfiledMsg(use2b));
      };
    }
  };
})();