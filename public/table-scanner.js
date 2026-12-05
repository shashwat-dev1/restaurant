export function initTableScanner(api, connect) {
  const get = id => document.getElementById(id)
  const dialog = get('tableScanner')
  const video = get('scannerVideo')
  const status = get('scannerStatus')
  const form = get('manualTableForm')
  const start = get('startScanner')
  const canvas = document.createElement('canvas')
  const context = canvas.getContext('2d',{willReadFrequently:true})
  let stream, timer, decoder
  let generation = 0
  let busy = false

  function stop() {
    generation++
    clearTimeout(timer)
    stream?.getTracks().forEach(track => track.stop())
    stream = null
    video.srcObject = null
    video.hidden = true
    start.disabled = false
  }

  function loadDecoder() {
    if (!decoder) decoder = new Promise((resolve,reject) => {
      const script = document.createElement('script')
      script.src = '/vendor/jsQR-1.4.0.js'
      script.onload = () => resolve(window.jsQR)
      script.onerror = () => { decoder = null; reject(new Error('Scanner couldn’t load. Try manual entry.')) }
      document.head.append(script)
    })
    return decoder
  }

  function decode(source,width,height,read) {
    const scale = Math.min(1,960 / Math.max(width,height))
    canvas.width = Math.max(1,Math.round(width * scale))
    canvas.height = Math.max(1,Math.round(height * scale))
    context.drawImage(source,0,0,canvas.width,canvas.height)
    const frame = context.getImageData(0,0,canvas.width,canvas.height)
    return read(frame.data,frame.width,frame.height)?.data
  }

  function fromQR(text) {
    let url
    try { url = new URL(text) } catch {}
    const table = url?.searchParams.get('table')
    const token = url?.searchParams.get('token')
    if (!url || url.origin !== location.origin || !['/menu','/'].includes(url.pathname) || !table || !token) {
      throw new Error('Use a Tasty Terrace table QR code.')
    }
    return api('table',null,'&' + new URLSearchParams({table,token})).then(state => ({...state,table,token}))
  }

  async function confirm(resolveTable) {
    if (busy) return
    stop()
    busy = true
    const attempt = generation
    status.textContent = 'Checking your table…'
    try {
      const table = await resolveTable()
      if (dialog.open && generation === attempt) {
        connect(table)
        dialog.close()
      }
    } catch (error) {
      if (dialog.open && generation === attempt) status.textContent = error.message
    } finally { busy = false }
  }

  get('chooseTable').onclick = () => { status.textContent = 'Use the QR code on your table.'; dialog.showModal() }
  get('closeScanner').onclick = () => dialog.close()
  dialog.addEventListener('close',stop)
  window.addEventListener('pagehide',stop)
  start.onclick = async () => {
    if (busy) return
    stop()
    const attempt = generation
    start.disabled = true
    status.textContent = 'Opening your camera…'
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw Error()
      const camera = await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'}},audio:false})
      if (!dialog.open || generation !== attempt) {
        camera.getTracks().forEach(track => track.stop())
        return
      }
      stream = camera
      const read = await loadDecoder()
      if (!dialog.open || generation !== attempt) return
      video.srcObject = stream
      video.hidden = false
      await video.play()
      status.textContent = 'Point your camera at the table QR.'
      function sample() {
        if (!dialog.open || generation !== attempt) return
        if (video.videoWidth && video.readyState >= 2) {
          const text = decode(video,video.videoWidth,video.videoHeight,read)
          if (text) { confirm(() => fromQR(text)); return }
        }
        timer = setTimeout(sample,220)
      }
      sample()
    } catch {
      if (generation !== attempt) return
      stop()
      status.textContent = 'Camera unavailable. Use a QR photo or enter the table number manually.'
    }
  }

  get('qrPhoto').onchange = async event => {
    const file = event.target.files[0]
    event.target.value = ''
    if (!file) return
    await confirm(async () => {
      if (file.size > 20000000) throw new Error('Choose a photo smaller than 20 MB.')
      const url = URL.createObjectURL(file)
      try {
        const image = new Image()
        image.src = url
        await image.decode()
        const read = await loadDecoder()
        const text = decode(image,image.naturalWidth,image.naturalHeight,read)
        if (!text) throw new Error('No QR code found. Try a clearer photo or manual entry.')
        return await fromQR(text)
      } finally { URL.revokeObjectURL(url) }
    })
  }
  form.onsubmit = event => {
    event.preventDefault()
    confirm(() => api('confirmTableNumber',Object.fromEntries(new FormData(form))))
  }
}
