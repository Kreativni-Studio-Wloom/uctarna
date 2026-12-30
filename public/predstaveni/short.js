window.uctarna = {
  name: "Účtárna",
  kind: "Pokladní systém",
  color: "#702ac5",
  bg: "#eee5ff",
  steps: [
    [
      "Káva na dvě klepnutí",
      "Ráno je u pokladny fronta. Dvě espressa a sušenku přidáte rovnou z oblíbených položek.",
    ],
    [
      "Karta zůstane v mobilu",
      "Fotoaparátem načtete kód z telefonu zákaznice. Účtárna najde její věrnostní kartu a přičte razítko.",
    ],
    [
      "Desátá káva je na mě",
      "Sleva se odečte přímo v košíku. Obsluha vidí, za co ji zákaznice dostala, i kolik zbývá zaplatit.",
    ],
  ],
  html: `<svg width="0" height="0" class="defs"><symbol id="qr" viewBox="-2 -2 33 33"><path fill="#fff" d="M-2-2h33v33H-2z"/><path fill="#160b22" d="M0 0h7v1H0zM9 0h1v1H9zM12 0h2v1H12zM16 0h1v1H16zM18 0h2v1H18zM22 0h7v1H22zM0 1h1v1H0zM6 1h1v1H6zM8 1h2v1H8zM11 1h1v1H11zM14 1h7v1H14zM22 1h1v1H22zM28 1h1v1H28zM0 2h1v1H0zM2 2h3v1H2zM6 2h1v1H6zM9 2h6v1H9zM16 2h1v1H16zM18 2h1v1H18zM22 2h1v1H22zM24 2h3v1H24zM28 2h1v1H28zM0 3h1v1H0zM2 3h3v1H2zM6 3h1v1H6zM11 3h5v1H11zM18 3h2v1H18zM22 3h1v1H22zM24 3h3v1H24zM28 3h1v1H28zM0 4h1v1H0zM2 4h3v1H2zM6 4h1v1H6zM8 4h2v1H8zM11 4h2v1H11zM14 4h1v1H14zM19 4h1v1H19zM22 4h1v1H22zM24 4h3v1H24zM28 4h1v1H28zM0 5h1v1H0zM6 5h1v1H6zM12 5h2v1H12zM19 5h1v1H19zM22 5h1v1H22zM28 5h1v1H28zM0 6h7v1H0zM8 6h1v1H8zM10 6h1v1H10zM12 6h1v1H12zM14 6h1v1H14zM16 6h1v1H16zM18 6h1v1H18zM20 6h1v1H20zM22 6h7v1H22zM13 7h2v1H13zM16 7h3v1H16zM0 8h1v1H0zM2 8h1v1H2zM4 8h1v1H4zM6 8h1v1H6zM9 8h2v1H9zM14 8h2v1H14zM17 8h1v1H17zM24 8h1v1H24zM27 8h1v1H27zM0 9h1v1H0zM2 9h4v1H2zM7 9h1v1H7zM14 9h2v1H14zM17 9h2v1H17zM20 9h1v1H20zM22 9h1v1H22zM25 9h1v1H25zM28 9h1v1H28zM1 10h3v1H1zM5 10h4v1H5zM10 10h1v1H10zM13 10h1v1H13zM20 10h1v1H20zM22 10h3v1H22zM26 10h3v1H26zM9 11h1v1H9zM11 11h1v1H11zM15 11h1v1H15zM17 11h1v1H17zM19 11h1v1H19zM21 11h3v1H21zM27 11h1v1H27zM0 12h2v1H0zM5 12h3v1H5zM9 12h1v1H9zM12 12h1v1H12zM16 12h2v1H16zM21 12h2v1H21zM25 12h1v1H25zM27 12h2v1H27zM2 13h1v1H2zM4 13h1v1H4zM7 13h1v1H7zM9 13h2v1H9zM13 13h1v1H13zM15 13h3v1H15zM20 13h3v1H20zM25 13h1v1H25zM28 13h1v1H28zM0 14h3v1H0zM5 14h2v1H5zM8 14h3v1H8zM14 14h3v1H14zM18 14h1v1H18zM21 14h1v1H21zM24 14h2v1H24zM27 14h2v1H27zM3 15h1v1H3zM5 15h1v1H5zM7 15h1v1H7zM9 15h2v1H9zM13 15h2v1H13zM16 15h3v1H16zM20 15h3v1H20zM25 15h1v1H25zM27 15h1v1H27zM0 16h1v1H0zM3 16h4v1H3zM8 16h3v1H8zM12 16h1v1H12zM14 16h2v1H14zM17 16h1v1H17zM19 16h5v1H19zM25 16h1v1H25zM27 16h2v1H27zM2 17h1v1H2zM5 17h1v1H5zM7 17h2v1H7zM11 17h2v1H11zM14 17h2v1H14zM17 17h2v1H17zM21 17h2v1H21zM25 17h2v1H25zM28 17h1v1H28zM0 18h1v1H0zM2 18h1v1H2zM5 18h2v1H5zM9 18h1v1H9zM11 18h1v1H11zM13 18h1v1H13zM17 18h1v1H17zM22 18h2v1H22zM27 18h2v1H27zM1 19h1v1H1zM12 19h1v1H12zM15 19h1v1H15zM17 19h1v1H17zM19 19h2v1H19zM23 19h1v1H23zM25 19h1v1H25zM27 19h1v1H27zM0 20h1v1H0zM2 20h2v1H2zM5 20h4v1H5zM12 20h1v1H12zM16 20h2v1H16zM20 20h5v1H20zM8 21h4v1H8zM13 21h1v1H13zM15 21h3v1H15zM20 21h1v1H20zM24 21h1v1H24zM26 21h3v1H26zM0 22h7v1H0zM9 22h3v1H9zM14 22h3v1H14zM19 22h2v1H19zM22 22h1v1H22zM24 22h2v1H24zM27 22h2v1H27zM0 23h1v1H0zM6 23h1v1H6zM9 23h1v1H9zM11 23h4v1H11zM16 23h3v1H16zM20 23h1v1H20zM24 23h2v1H24zM27 23h2v1H27zM0 24h1v1H0zM2 24h3v1H2zM6 24h1v1H6zM8 24h4v1H8zM14 24h4v1H14zM20 24h5v1H20zM27 24h1v1H27zM0 25h1v1H0zM2 25h3v1H2zM6 25h1v1H6zM9 25h2v1H9zM14 25h2v1H14zM21 25h1v1H21zM23 25h2v1H23zM26 25h1v1H26zM0 26h1v1H0zM2 26h3v1H2zM6 26h1v1H6zM8 26h1v1H8zM11 26h3v1H11zM17 26h1v1H17zM19 26h2v1H19zM23 26h3v1H23zM28 26h1v1H28zM0 27h1v1H0zM6 27h1v1H6zM10 27h1v1H10zM12 27h1v1H12zM15 27h1v1H15zM17 27h1v1H17zM19 27h2v1H19zM22 27h1v1H22zM27 27h1v1H27zM0 28h7v1H0zM8 28h2v1H8zM11 28h7v1H11zM19 28h2v1H19zM23 28h3v1H23zM27 28h2v1H27z"/></symbol><symbol id="ean" viewBox="0 0 95 50" preserveAspectRatio="none"><path fill="#160b22" d="M0 0h1v50H0zM2 0h1v50H2zM6 0h2v50H6zM9 0h1v50H9zM13 0h2v50H13zM16 0h1v50H16zM18 0h1v50H18zM21 0h3v50H21zM25 0h2v50H25zM29 0h2v50H29zM32 0h2v50H32zM37 0h1v50H37zM39 0h1v50H39zM42 0h3v50H42zM46 0h1v50H46zM48 0h1v50H48zM50 0h3v50H50zM55 0h1v50H55zM57 0h2v50H57zM61 0h2v50H61zM64 0h1v50H64zM67 0h1v50H67zM71 0h3v50H71zM75 0h1v50H75zM78 0h3v50H78zM83 0h1v50H83zM85 0h1v50H85zM88 0h1v50H88zM92 0h1v50H92zM94 0h1v50H94z"/></symbol><symbol id="jar" viewBox="0 0 220 290">
  <rect x="14" y="52" width="192" height="230" rx="38" fill="#e8920c"/>
  <path d="M14 104h192v140a38 38 0 0 1-38 38H52a38 38 0 0 1-38-38z" fill="#f6a81c"/>
  <path d="M30 84c0-10 6-16 14-16s10 6 10 14v150c0 8-4 12-10 12s-14-6-14-14z" fill="#ffd36b" opacity=".75"/>
  <rect x="28" y="8" width="164" height="52" rx="13" fill="#5a189a"/><path d="M28 34h164v13a13 13 0 0 1-13 13H41a13 13 0 0 1-13-13z" fill="#451077"/>
  <rect x="36" y="100" width="148" height="152" rx="12" fill="#fffaf0"/>
  <path d="M110 110l10 6v12l-10 6-10-6v-12z" fill="#f6a81c"/><path d="M87 116l7 4v9l-7 4-7-4v-9zM133 116l7 4v9l-7 4-7-4v-9z" fill="#ffd36b"/>
  <text x="110" y="156" text-anchor="middle" font-family="Funnel Display,sans-serif" font-weight="700" font-size="19" fill="#2a1140">Med květový</text>
  <use href="#ean" x="54" y="168" width="112" height="54"/>
  <text x="110" y="238" text-anchor="middle" font-family="Spline Sans Mono,monospace" font-size="11" fill="#2a1140" textLength="112">2000150018908</text>
</symbol><symbol id="cup" viewBox="0 0 160 210">
  <path d="M22 44h116l-14 150a12 12 0 0 1-12 11H48a12 12 0 0 1-12-11z" fill="#fffaf0"/><path d="M104 44h34l-14 150a12 12 0 0 1-12 11H92z" fill="#e9dcc8"/>
  <path d="M27 92h106l-7 66H34z" fill="#9333ea"/><path d="M100 92h33l-7 66H94z" fill="#7e22ce"/>
  <path d="M80 106c12 0 18 10 18 19s-6 19-18 19-18-10-18-19 6-19 18-19z" fill="#fffaf0"/><path d="M82 107c-8 8 6 20-3 36" stroke="#7e22ce" stroke-width="4" fill="none" stroke-linecap="round"/>
  <rect x="12" y="24" width="136" height="24" rx="8" fill="#2a1140"/><path d="M28 6h104l8 20H20z" fill="#3d1a5c"/>
</symbol><symbol id="cookie" viewBox="0 0 160 160">
  <path d="M80 6c22-4 38 10 52 24s24 30 21 52-12 40-31 54-38 20-60 15-36-20-47-39S2 74 12 52 40 10 80 6z" fill="#d98e45"/>
  <path d="M153 82c-3 22-12 40-31 54s-38 20-60 15-36-20-47-39c30 26 100 24 138-30z" fill="#bd7330"/>
  <g fill="#4a2413"><path d="M52 40l16-6 8 14-14 8zM98 34l15 5-3 15-15-2zM36 80l14-5 9 12-12 9zM84 72l17-4 5 16-16 5zM118 82l14 0 1 14-14 3zM64 108l14-6 9 13-13 8zM102 112l13-3 4 12-12 5z"/></g>
</symbol><symbol id="bottle" viewBox="0 0 110 260">
  <path d="M40 34h30v44c0 14 26 22 26 50v110a16 16 0 0 1-16 16H30a16 16 0 0 1-16-16V128c0-28 26-36 26-50z" fill="#ff8a66"/>
  <path d="M70 34v44c0 14 26 22 26 50v110a16 16 0 0 1-16 16H66c10-60 8-150-10-220z" fill="#f16a45"/>
  <rect x="36" y="8" width="38" height="28" rx="6" fill="#2a1140"/><path d="M14 146h82v62H14z" fill="#fffaf0"/>
  <circle cx="55" cy="177" r="19" fill="#ffc83d"/><path d="M55 161v32M39 177h32M44 166l22 22M66 166l-22 22" stroke="#fffaf0" stroke-width="3"/>
</symbol></svg><div class="uc"><header class="between"><svg width="30" height="30" viewBox="0 0 30 30"><path d="M2 6H28M2 15H23M2 24H28" stroke="currentColor" stroke-width="2.5"/></svg><strong>Účtárna</strong><svg width="31" height="31" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M3 9V3H9M15 3H21V9M21 15V21H15M9 21H3V15M7 7V17M11 7V17M16 7V17"/></svg></header>
<div class="between"><b>Prodej</b><span>Na Rohu ⌄</span></div>
<div class="items">${["Espresso", "Cookie", "Limonáda", "Med květový"].map((x, i) => `<section><svg><use href="#${["cup", "cookie", "bottle", "jar"][i]}"/></svg><b>${x}</b>${[55, 45, 65, 189][i]} Kč</section>`).join("")}</div>
<article><div class="between"><b>Košík</b><span>3 položky</span></div><div class="between">2 × Espresso <b>110 Kč</b></div><div class="between">1 × Cookie <b>45 Kč</b></div><div class="action">Zaplatit 155 Kč</div></article>
<aside><h3>Věrnostní karta</h3><svg><use href="#qr"/></svg><i></i>Jana N.</aside>
<div class="reward"><b>Jana N. &nbsp; · &nbsp; 10 / 10</b><p>● ● ● ● ● ● ● ● ● ★</p><div class="between">10. káva zdarma <b>−55 Kč</b></div></div></div>`,
  draw(el, p) {
    let s = p(0.23, 0.36) - p(0.57, 0.69);
    el.querySelector("aside").style.transform =
      "translateY(" + 105 * (1 - s) + "%)";
    el.querySelector("aside i").style.top = 250 + 260 * p(0.36, 0.57) + "px";
    el.querySelector(".reward").style.opacity = p(0.61, 0.72);
    const count =
      el.dataset.preview === "true"
        ? 3
        : Number(p(0.01, 0.04) > 0.5) +
          Number(p(0.08, 0.11) > 0.5) +
          Number(p(0.16, 0.19) > 0.5);
    const cart = el.querySelector("article");
    const discount = p(0.62, 0.67) > 0.5;
    cart.querySelector("span").textContent = [
      "Prázdný",
      "1 položka",
      "2 položky",
      "3 položky",
    ][count];
    cart.children[1].style.visibility = count ? "visible" : "hidden";
    cart.children[1].firstChild.nodeValue = Math.min(2, count) + " × Espresso ";
    cart.children[1].querySelector("b").textContent =
      Math.min(2, count) * 55 + " Kč";
    cart.children[2].style.visibility = count === 3 ? "visible" : "hidden";
    cart.querySelector(".action").textContent =
      "Zaplatit " + (discount ? 100 : [0, 55, 110, 155][count]) + " Kč";
    el.querySelectorAll("section").forEach((a, i) => {
      const tap = (t) => p(t, t + 0.025) - p(t + 0.025, t + 0.062);
      a.style.transform =
        "scale(" +
        (1 - 0.12 * (i === 0 ? tap(0) + tap(0.07) : i === 1 ? tap(0.15) : 0)) +
        ")";
    });
  },
};
