// Estilos de dibujo de prueba: grabado antiguo (B2) y curvas de nivel (C2).
// Todo se guarda como direcciones del mundo, así las líneas quedan fijas al cerro.
(() => {
  const G = Math.PI / 180, PASO = 0.2, N = 1800, RT = 6371e3
  const NOMBRES = { linea: 'Línea', grabado: 'Grabado', curvas: 'Curvas' }
  const el = id => document.getElementById(id)
  let estilo = localStorage.getItem('estilo') in NOMBRES ? localStorage.getItem('estilo') : 'grabado'
  let fondo = Number(localStorage.getItem('fondo') ?? 60)
  let datos = null

  // Cada tramo: 6 números (dirección a, dirección b) y un grosor; `ini` indexa por rumbo.
  const lista = () => ({ v: [], g: [], ini: new Int32Array(N + 1) })
  const cerrar = l => ({ v: new Float32Array(l.v), g: new Uint8Array(l.g), ini: l.ini })
  const dir = (az, tan) => { const c = 1 / Math.hypot(1, tan); return [c * Math.sin(az), c * Math.cos(az), c * tan] }

  function calcular(terreno, ojo) {
    datos = null
    const mE = 111320 * Math.cos(ojo.lat * G), mN = 110574
    const alt = (x, y) => terreno.altura(ojo.lon + x / mE, ojo.lat + y / mN)
    const luz = [-0.449, 0.748, 0.549]
    const rayos = [], tonos = []
    for (let i = 0; i < N; i++) {
      const az = i * PASO * G, s = Math.sin(az), c = Math.cos(az), rayo = []
      let max = -Infinity
      for (let d = 20, k = 0; d < 4e4; d += Math.min(60, Math.max(8, d * 0.003)), k++) {
        const h = alt(d * s, d * c)
        if (Number.isNaN(h)) break
        const tan = (h - 0.87 * d * d / (2 * RT) - ojo.altura) / d
        if (tan <= max) continue
        max = tan
        if (d < 500) continue
        const e = Math.max(20, d * 0.004)
        const gx = (alt(d * s + e, d * c) - alt(d * s - e, d * c)) / (2 * e)
        const gy = (alt(d * s, d * c + e) - alt(d * s, d * c - e)) / (2 * e)
        const t = (-gx * luz[0] - gy * luz[1] + luz[2]) / Math.sqrt(1 + gx * gx + gy * gy)
        const p = { k, d, h, tan, t: Number.isNaN(t) ? luz[2] : t }
        rayo.push(p)
        if (d > 900) tonos.push(p.t)
      }
      rayos.push(rayo)
    }
    tonos.sort((a, b) => a - b)
    const lo = tonos[Math.floor(tonos.length * 0.03)] ?? 0, hi = tonos[Math.floor(tonos.length * 0.97)] ?? 1
    const sombra = t => 1 - Math.min(1, Math.max(0, (t - lo) / (hi - lo || 1)))

    const cruces = rayos.map(rayo => {
      const r = []
      for (let j = 1; j < rayo.length; j++) {
        const a = rayo[j - 1], b = rayo[j]
        if (b.k !== a.k + 1 || a.h === b.h) continue
        const iv = 12.5 * 2 ** Math.max(0, Math.ceil(Math.log2(b.d * 0.007 / 12.5)))
        for (let n = Math.ceil(Math.min(a.h, b.h) / iv); n * iv < Math.max(a.h, b.h); n++) {
          const f = (n * iv - a.h) / (b.h - a.h)
          r.push({ n: n * iv, maestra: n * iv % Math.max(100, 4 * iv) === 0, d: a.d + f * (b.d - a.d),
            tan: a.tan + f * (b.tan - a.tan), t: sombra(a.t + f * (b.t - a.t)) })
        }
      }
      return r
    })
    const curvas = lista(), trama = lista()
    const ESP = 0.45, PEND = 0.75
    for (let i = 0; i < N; i++) {
      curvas.ini[i] = curvas.g.length; trama.ini[i] = trama.g.length
      const a0 = i * PASO * G, a1 = (i + 1) * PASO * G
      for (const p of cruces[i]) {
        let q = null, m = 0.12
        for (const o of cruces[(i + 1) % N]) {
          const dif = Math.abs(Math.log(o.d / p.d))
          if (o.n === p.n && dif < m && Math.abs(o.tan - p.tan) < 0.012) { m = dif; q = o }
        }
        if (!q) continue
        curvas.v.push(...dir(a0, p.tan), ...dir(a1, q.tan))
        // bits 0-1: grosor según la sombra; bit 2: curva maestra
        curvas.g.push(Math.min(3, Math.floor((p.t + q.t) * 2)) + (p.maestra ? 4 : 0))
      }
      // Trama diagonal solo donde hay sombra
      const rayo = rayos[i]
      for (let j = 1; j < rayo.length; j++) {
        const a = rayo[j - 1], b = rayo[j]
        if (b.k !== a.k + 1 || b.d < 900) continue
        const s = sombra(b.t)
        if (s < 0.58) continue
        const x = i * PASO * PEND, y0 = Math.atan(a.tan) / G, y1 = Math.atan(b.tan) / G
        for (let n = Math.ceil((y0 - x) / ESP); n * ESP + x < y1; n++) {
          const y = n * ESP + x
          trama.v.push(...dir(a0, Math.tan(y * G)), ...dir(a1, Math.tan((y + PASO * PEND) * G)))
          trama.g.push(s > 0.78 ? 1 : 0)
        }
      }
    }
    curvas.ini[N] = curvas.g.length; trama.ini[N] = trama.g.length
    datos = { curvas: cerrar(curvas), trama: cerrar(trama) }
  }

  function dibujar(ctx, cam, vista, filos) {
    if (estilo === 'linea' || !datos) return false
    const { derecha: R, arriba: U, frente: F } = cam, { ancho, alto, focal } = vista
    const P = (x, y, z) => {
      const w = F[0] * x + F[1] * y + F[2] * z
      return w < 0.05 ? null : [ancho / 2 + focal * (R[0] * x + R[1] * y + R[2] * z) / w, alto / 2 - focal * (U[0] * x + U[1] * y + U[2] * z) / w]
    }
    const rumbo = Math.atan2(F[0], F[1]) / G
    const medio = Math.abs(F[2]) > 0.7 ? 180 : Math.min(180, Math.atan(Math.hypot(ancho, alto) / 2 / focal) / G / Math.sqrt(1 - F[2] * F[2]) + 2)
    const fuera = (a, b) => Math.max(a[0], b[0]) < 0 || Math.min(a[0], b[0]) > ancho || Math.max(a[1], b[1]) < 0 || Math.min(a[1], b[1]) > alto
    const trazar = (l, grupos, grupo) => {
      const total = Math.min(N, Math.ceil(2 * medio / PASO)), i0 = Math.floor((rumbo - medio) / PASO)
      for (let k = 0; k < total; k++) {
        const i = ((i0 + k) % N + N) % N
        for (let s = l.ini[i]; s < l.ini[i + 1]; s++) {
          const o = s * 6, v = l.v, a = P(v[o], v[o + 1], v[o + 2]), b = a && P(v[o + 3], v[o + 4], v[o + 5])
          if (!b || fuera(a, b)) continue
          const g = grupos[grupo(l.g[s])]
          g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1])
        }
      }
    }
    const caminos = n => Array.from({ length: n }, () => new Path2D())
    const linea = (c, w, color) => { ctx.lineWidth = w; ctx.strokeStyle = color; ctx.stroke(c) }

    // Silueta: horizonte, filos interiores y superficie del terreno hacia abajo
    const [horizonte, interior] = caminos(2), borde = []
    for (const f of filos) {
      const a = P(...f.a), b = a && P(...f.b)
      if (!b) continue
      if (f.horizonte) borde.push([a, b])
      if (fuera(a, b)) continue
      const c = f.horizonte ? horizonte : interior
      c.moveTo(...a); c.lineTo(...b)
    }
    const n = Math.hypot(R[2], U[2]) || 1, bx = -R[2] / n * 4000, by = U[2] / n * 4000
    const suelo = new Path2D()
    for (const [a, b] of borde) {
      if (Math.max(a[0], b[0]) < -4000 || Math.min(a[0], b[0]) > 4000 + ancho) continue
      // Orden fijo de vértices: los solapes no se restan. Medio píxel extra evita rendijas.
      const m = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, ex = (b[0] - a[0]) / m * 0.6, ey = (b[1] - a[1]) / m * 0.6
      suelo.moveTo(a[0] - ex, a[1] - ey); suelo.lineTo(b[0] + ex, b[1] + ey)
      suelo.lineTo(b[0] + ex + bx, b[1] + ey + by); suelo.lineTo(a[0] - ex + bx, a[1] - ey + by); suelo.closePath()
    }
    const f = fondo / 100
    ctx.save(); ctx.lineCap = 'round'; ctx.lineJoin = 'round'
    if (estilo === 'grabado') {
      ctx.fillStyle = `rgba(240, 228, 200, ${f * 0.75})`; ctx.fillRect(0, 0, ancho, alto)
      ctx.fillStyle = `rgba(240, 228, 200, ${f})`; ctx.fill(suelo)
      const c = caminos(4), t = caminos(2), tinta = '#2b1d12'
      trazar(datos.curvas, c, g => g & 3); trazar(datos.trama, t, g => g)
      ;[0.55, 0.85, 1.2, 1.6].forEach((w, i) => linea(c[i], w, tinta))
      linea(t[0], 0.7, tinta); linea(t[1], 1.2, tinta)
      linea(interior, 1.3, tinta); linea(horizonte, 2.2, tinta)
    } else {
      ctx.fillStyle = `rgba(18, 40, 39, ${f * 0.75})`; ctx.fillRect(0, 0, ancho, alto)
      ctx.fillStyle = `rgba(29, 64, 61, ${f})`; ctx.fill(suelo)
      const c = caminos(2)
      trazar(datos.curvas, c, g => g >> 2)
      linea(c[0], 0.9, 'rgba(143, 211, 182, 0.85)'); linea(c[1], 1.5, '#ffd27a')
      linea(interior, 1.2, 'rgba(244, 241, 228, 0.75)'); linea(horizonte, 2.4, '#f4f1e4')
    }
    ctx.restore()
    return true
  }

  const boton = el('estilo'), barra = el('fondo')
  const mostrar = () => { boton.textContent = `Estilo: ${NOMBRES[estilo]}`; el('fondo-valor').textContent = `${fondo}%`; barra.value = fondo }
  boton.addEventListener('click', () => {
    const k = Object.keys(NOMBRES); estilo = k[(k.indexOf(estilo) + 1) % k.length]
    localStorage.setItem('estilo', estilo); mostrar()
  })
  barra.addEventListener('input', () => { fondo = Number(barra.value); localStorage.setItem('fondo', fondo); mostrar() })
  mostrar()
  window.ESTILOS = { calcular, dibujar }
})()
