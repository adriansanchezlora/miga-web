// Escaneo móvil de códigos de barras para Miga.
// La cámara y la decodificación ocurren en el dispositivo; no se sube ninguna imagen.
let scannerStream = null
let scannerReader = null
let scannerTimer = null
let scannerMode = 'despensa'
let scannerBusy = false

function normalizeBarcode(value) {
  return String(value || '').replace(/\D/g, '')
}

function validBarcode(code) {
  if (![8, 12, 13].includes(code.length)) return false
  const digits = [...code].map(Number)
  const check = digits.pop()
  const sum = digits.reverse().reduce((total, digit, index) => total + digit * (index % 2 ? 1 : 3), 0)
  return (10 - (sum % 10)) % 10 === check
}

function stopScanner() {
  if (scannerTimer) clearInterval(scannerTimer)
  scannerTimer = null
  if (scannerReader?.reset) scannerReader.reset()
  scannerReader = null
  if (scannerStream) scannerStream.getTracks().forEach(track => track.stop())
  scannerStream = null
  scannerBusy = false
}

function scannerStatus(text) {
  const node = el('scannerStatus')
  if (node) node.textContent = text
}

async function openScanner(mode = 'despensa') {
  scannerMode = mode
  stopScanner()
  modal.oncancel = stopScanner
  modal.innerHTML = `<div class="row"><h2>Escanear producto</h2><button type="button" class="plain" onclick="closeScanner()">Cerrar</button></div>
  <p class="muted">Apunta al código de barras del envase. La imagen no sale de tu móvil.</p>
  <div class="scannerFrame"><video id="scannerVideo" playsinline muted></video><div class="scannerGuide" aria-hidden="true"></div></div>
  <p id="scannerStatus" role="status">Abriendo la cámara…</p>
  <label>Código manual<input id="scannerManual" inputmode="numeric" autocomplete="off" placeholder="Ej. 8412345678905"></label>
  <button type="button" class="primary" onclick="submitManualBarcode()">Usar este código</button>`
  if (!modal.open) modal.showModal()
  modal.scrollTop = 0

  const video = el('scannerVideo')
  try {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('camera-unavailable')
    scannerStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' } },
      audio: false
    })
    video.srcObject = scannerStream
    await video.play()
    scannerStatus('Buscando un código de barras…')
    await decodeScannerVideo(video)
  } catch (error) {
    stopScanner()
    scannerStatus('No se ha podido abrir la cámara. Revisa el permiso del navegador o escribe el código a mano.')
  }
}

async function decodeScannerVideo(video) {
  if ('BarcodeDetector' in window) {
    try {
      const detector = new BarcodeDetector({ formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e'] })
      scannerTimer = setInterval(async () => {
        if (scannerBusy || !scannerStream) return
        scannerBusy = true
        try {
          const codes = await detector.detect(video)
          const code = normalizeBarcode(codes[0]?.rawValue)
          if (code) handleBarcode(code)
        } catch {}
        scannerBusy = false
      }, 350)
      return
    } catch {}
  }

  // Safari/iOS no siempre ofrece BarcodeDetector. ZXing se carga solo al escanear
  // y decodifica localmente sobre el mismo vídeo.
  try {
    const zxing = await import('https://cdn.jsdelivr.net/npm/@zxing/browser@0.1.5/+esm')
    if (!scannerStream) return
    scannerReader = new zxing.BrowserMultiFormatReader()
    await scannerReader.decodeFromVideoElement(video, result => {
      const code = normalizeBarcode(result?.getText?.())
      if (code) handleBarcode(code)
    })
  } catch (error) {
    if (scannerStream) scannerStatus('Este navegador no ha podido leer con la cámara. Escribe el código a mano.')
  }
}

function closeScanner() {
  stopScanner()
  modal.close()
}

function submitManualBarcode() {
  const code = normalizeBarcode(el('scannerManual')?.value)
  if (!code) {
    scannerStatus('Escribe primero el código del envase.')
    return
  }
  handleBarcode(code)
}

function handleBarcode(rawCode) {
  const code = normalizeBarcode(rawCode)
  if (!validBarcode(code)) {
    scannerStatus('Ese código no parece válido. Comprueba los números o vuelve a escanearlo.')
    return
  }
  stopScanner()
  if (navigator.vibrate) navigator.vibrate(60)
  const linked = state.barcodes?.[code]
  if (linked && lookup(linked.id)) confirmScannedProduct(code, linked)
  else linkScannedProduct(code)
}

function addScannedToPantry(id, grams) {
  const foodId = materialize(id)
  const total = weight(stock(foodId) + grams, 1)
  state.stock ??= {}
  state.stockMeasures ??= {}
  state.stock[foodId] = total
  state.stockMeasures[foodId] = [foodId, total, 'g', total, 1]
  remember([[foodId, grams]])
  return foodId
}

function confirmScannedProduct(code, linked) {
  const name = lookup(linked.id)[0]
  form('Producto reconocido',
    `<p><b>${esc(name)}</b></p><p class="muted">Código ${esc(code)} · Envase vinculado de ${Number(linked.g).toLocaleString('es-ES')} g.</p>` +
    field('Envases', 1, 1, 1) +
    field('Gramos por envase', linked.g, 0.001, 'any') +
    `<p class="muted">${scannerMode === 'compra' ? 'Al confirmar entrará en tu despensa y la cesta se recalculará.' : 'Al confirmar se sumará a lo que ya tienes en casa.'}</p>`,
    'Añadir a la despensa',
    ([packs, grams]) => {
      state.barcodes[code] = { id: materialize(linked.id), g: +grams }
      addScannedToPantry(linked.id, +packs * +grams)
    })
}

function linkScannedProduct(code) {
  form('Vincular código',
    `<p class="muted">Código ${esc(code)}. Es la primera vez que Miga lo ve: elige el alimento y el peso aprovechable del envase. La próxima vez lo reconocerá.</p>` +
    picker() +
    field('Gramos aprovechables por envase', '', 0.001, 'any') +
    field('Envases', 1, 1, 1),
    'Vincular y añadir',
    ([foodId, grams, packs]) => {
      const id = materialize(+foodId)
      state.barcodes ??= {}
      state.barcodes[code] = { id, g: +grams }
      addScannedToPantry(id, +packs * +grams)
    })
  refresh('pick')
  el('pickSearch')?.focus()
}
