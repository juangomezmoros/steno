// Ajuste automático: busca en la imagen el borde cielo-cerro y lo encaja con el perfil calculado.
// Corrige rumbo, inclinación y campo de visión. Si la coincidencia no es clara, no mueve nada.
(() => {
  const G = Math.PI / 180, CADA = 600
  const el = id => document.getElementById(id)
  const lienzo = document.createElement('canvas'), ctx = lienzo.getContext('2d', { willReadFrequently: true })
  let activo = localStorage.getItem('auto') !== 'no'
  let filosPrevios = null, perfil = null, ajuste = null, ultimo = 0, previo = null, meta = null
  let arrastre = null, tocando = false, estado = '', ultimaPose = null, quieto = 0
  const info = {}

  // Dirección del horizonte cada 0,1° de rumbo
  function leerPerfil(filos) {
    perfil = new Float32Array(3600 * 3).fill(NaN)
    for (const f of filos) if (f.horizonte) {
      const i = (Math.round(Math.atan2(f.a[0], f.a[1]) / G * 10) + 3600) % 3600
      perfil.set(f.a, i * 3)
    }
  }

  // Mapa de bordes: claro arriba y oscuro abajo, con preferencia por el primero bajo el cielo
  function bordes(fuente, fw, fh, vista) {
    const esc = 230 / vista.focal, w = Math.round(vista.ancho * esc), h = Math.round(vista.alto * esc)
    lienzo.width = w; lienzo.height = h
    const s = Math.max(w / fw, h / fh)
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(fuente, (w - fw * s) / 2, (h - fh * s) / 2, fw * s, fh * s)
    const px = ctx.getImageData(0, 0, w, h).data, L = new Float32Array(w * h)
    for (let i = 0; i < L.length; i++) L[i] = px[i * 4] * 0.1 + px[i * 4 + 1] * 0.35 + px[i * 4 + 2] * 0.55
    const suave = new Float32Array(w * h)
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const a = Math.max(0, x - 1), b = Math.min(w - 1, x + 1), o = y * w
      suave[o + x] = (L[o + a] + L[o + x] * 2 + L[o + b]) / 4
    }
    let E = new Float32Array(w * h)
    const topes = []
    for (let x = 0; x < w; x++) {
      let tope = 0
      for (let y = 3; y < h - 3; y++) {
        const v = k => suave[(y + k) * w + x]
        const d = (v(-3) + v(-2) + v(-1) - v(1) - v(2) - v(3)) / 3
        E[y * w + x] = d; if (d > tope) tope = d
      }
      topes.push(tope)
    }
    topes.sort((a, b) => a - b)
    const ref = Math.max(7, topes[Math.floor(w * 0.5)] * 0.6)
    const D = E.slice()
    for (let x = 0; x < w; x++) {
      let visto = 0
      for (let y = 0; y < h; y++) {
        const i = y * w + x, atras = y > 6 ? Math.min(1, Math.abs(D[i - 6 * w]) / ref) : 0
        E[i] = Math.max(0, Math.min(1, E[i] / ref))
        E[i] *= 1 - 0.75 * visto
        // `visto` usa el valor crudo de 6 filas antes, así un borde no se castiga a sí mismo
        visto = Math.max(visto, atras > 0.6 ? atras : 0)
      }
    }
    const N = new Float32Array(w * h)
    for (let x = 0; x < w; x++) for (let y = 4; y < h - 4; y++) {
      const i = y * w + x, d = D[i]
      if (d > 0 && d >= D[i - w] && d > D[i + w] && d >= D[i - 2 * w] && d > D[i + 2 * w]) N[i] = E[i]
    }
    E = N
    return { w, h, fino: difuso(E, w, h, 2), grueso: difuso(E, w, h, 3), focal: 230 }
  }
  function difuso(E, w, h, r) {
    // Máximo vertical con caída lineal: tolera errores de r píxeles
    const S = new Float32Array(w * h)
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let m = 0
      for (let k = -r; k <= r; k++) {
        const q = y + k
        if (q >= 0 && q < h) m = Math.max(m, E[q * w + x] * (1 - Math.abs(k) / (r + 1)))
      }
      S[y * w + x] = m
    }
    return S
  }

  function puntaje(mapa, tabla, cam, focal, paso) {
    const { w, h } = mapa, { derecha: R, arriba: U, frente: F } = cam
    const rumbo = Math.atan2(F[0], F[1]) / G, medio = Math.min(80, Math.atan(Math.hypot(w, h) / 2 / focal) / G + 3)
    let suma = 0, dentro = 0, total = 0, buenos = 0
    for (let a = Math.round((rumbo - medio) * 10), fin = (rumbo + medio) * 10; a < fin; a += paso) {
      const o = ((a % 3600 + 3600) % 3600) * 3, x = perfil[o], y = perfil[o + 1], z = perfil[o + 2]
      if (x !== x) continue
      const d = F[0] * x + F[1] * y + F[2] * z
      if (d < 0.1) continue
      const px = w / 2 + focal * (R[0] * x + R[1] * y + R[2] * z) / d
      if (px < 1 || px >= w - 1) continue
      total++
      const py = h / 2 - focal * (U[0] * x + U[1] * y + U[2] * z) / d
      if (py < 4 || py >= h - 4) continue
      const q = py - 0.5, y0 = q | 0, t = q - y0, i = y0 * w + (px | 0), v = tabla[i] * (1 - t) + tabla[i + w] * t
      dentro++; suma += v; if (v > 0.3) buenos++
    }
    if (total < 8 || dentro < total * 0.6) return { p: 0, buenos: 0 }
    return { p: suma / total, buenos: buenos / total }
  }

  function buscar(mapa, base, girar, centro, rangoGiro, rangoCab) {
    const cand = []
    for (let g = -rangoGiro; g <= rangoGiro; g += 0.5) for (let c = -rangoCab; c <= rangoCab; c += 0.5) {
      const giro = centro.giro + g, cab = centro.cabeceo + c
      cand.push({ giro, cab, p: puntaje(mapa, mapa.grueso, girar(base, giro, cab), mapa.focal, 4).p })
    }
    cand.sort((a, b) => b.p - a.p)
    // Afina los mejores candidatos con el mapa nítido, incluido el campo de visión
    const finos = []
    for (const c of cand) {
      if (finos.length >= 4) break
      if (finos.some(f => Math.abs(f.g0 - c.giro) < 3 && Math.abs(f.c0 - c.cab) < 1.5)) continue
      const m = { g0: c.giro, c0: c.cab, giro: c.giro, cab: c.cab, z: 1, p: -1, buenos: 0 }
      const probar = (giro, cab, z) => {
        if (Math.abs(z - 1) > 0.12) return false
        const r = puntaje(mapa, mapa.fino, girar(base, giro, cab), mapa.focal * z, 2), p = r.p - Math.abs(z - 1) * 0.3
        if (p <= m.p + 1e-6) return false
        Object.assign(m, { giro, cab, z, p, buenos: r.buenos }); return true
      }
      for (const z of [0.9, 0.95, 1, 1.05, 1.1]) for (let g = -1; g <= 1; g += 0.25) for (let k = -1.5; k <= 1.5; k += 0.25) probar(c.giro + g, c.cab + k, z)
      for (const q of [0.2, 0.1, 0.05]) for (let n = 0, sigue = true; sigue && n < 12; n++) {
        sigue = false
        for (const [g, k, z] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1], [0, 1, 1], [0, -1, 1], [0, 1, -1], [0, -1, -1], [1, 1, 0], [-1, -1, 0], [1, -1, 0], [-1, 1, 0]])
          if (probar(m.giro + g * q, m.cab + k * q, m.z + z * q / 10)) sigue = true
      }
      finos.push(m)
    }
    finos.sort((a, b) => b.p - a.p)
    const m = finos[0], otro = finos.find(f => Math.abs(f.giro - m.giro) > 2 || Math.abs(f.cab - m.cab) > 1.2)
    return { ...m, margen: otro ? m.p / Math.max(0.01, otro.p) : 9 }
  }

  // Se llama en cada cuadro, antes de pintar el dibujo
  function cuadro({ base, vista, filos, video, fondo, simulador, H, girar, campo, ponerCampo }) {
    if (H !== ajuste) { ajuste = H; previo = meta = arrastre = null; estado = '' }
    if (!activo || !filos.length) { meta = null; return }
    if (filos !== filosPrevios) { filosPrevios = filos; leerPerfil(filos); previo = null }
    if (tocando) { meta = previo = null; return }
    if (meta) {
      H.giro += (meta.giro - H.giro) * 0.12; H.cabeceo += (meta.cab - H.cabeceo) * 0.12
      if (meta.campo) { const d = meta.campo - campo; if (Math.abs(d) > 0.05) ponerCampo(campo + d * 0.12); else meta.campo = 0 }
    }
    // Solo analiza con el celular casi quieto: la imagen llega un poco después que los sensores
    const t = performance.now(), f = base.frente
    if (ultimaPose) {
      const giro = Math.hypot(f[0] - ultimaPose.f[0], f[1] - ultimaPose.f[1], f[2] - ultimaPose.f[2]) / G
      if (giro / Math.max(1, t - ultimaPose.t) * 1000 > 6) quieto = t
    }
    ultimaPose = { f: [...f], t }
    if (t - ultimo < CADA || t - quieto < 250) return
    ultimo = t
    const inclinado = Math.abs(base.derecha[2]) > 0.3 || Math.abs(f[2]) > 0.6
    if (inclinado || (!simulador && !(video.videoWidth > 0))) return
    const mapa = simulador ? bordes(fondo, fondo.width, fondo.height, vista) : bordes(video, video.videoWidth, video.videoHeight, vista)
    const r = arrastre ? buscar(mapa, base, girar, arrastre, 4, 2.5) : buscar(mapa, base, girar, { giro: 0, cabeceo: 0 }, 20, 5)
    const claro = r.p > 0.58 && r.buenos > 0.7 && r.margen > 1.18
    Object.assign(info, { ...r, claro, ms: performance.now() - t })
    if (!claro) { previo = null; estado = meta || estado === 'ajustado' ? 'ajustado' : 'buscando'; return }
    // Dos lecturas seguidas deben coincidir
    if (previo && Math.abs(previo.giro - r.giro) < 0.8 && Math.abs(previo.cab - r.cab) < 0.6) {
      const nuevo = 2 * Math.atan(Math.tan(campo / 2 * G) / r.z) / G
      meta = { giro: r.giro, cab: r.cab, campo: Math.abs(nuevo - campo) > 0.4 ? nuevo : 0 }
      estado = 'ajustado'
    }
    previo = r
  }

  const M = el('lienzo')
  M.addEventListener('pointerdown', () => { tocando = true })
  for (const e of ['pointerup', 'pointercancel']) M.addEventListener(e, () => {
    tocando = false; estado = 'buscando'
    // Tras arrastrar, solo busca cerca de donde quedó la línea
    if (ajuste) arrastre = { giro: ajuste.giro, cabeceo: ajuste.cabeceo }
  })
  const casilla = el('auto')
  casilla.checked = activo
  casilla.addEventListener('change', () => { activo = casilla.checked; localStorage.setItem('auto', activo ? 'si' : 'no'); previo = meta = null; estado = '' })
  const texto = () => !activo ? 'Ajuste manual' : estado === 'ajustado' ? 'Ajustado al cerro' : 'Buscando el cerro…'
  window.AUTO = { cuadro, texto, info }
})()
