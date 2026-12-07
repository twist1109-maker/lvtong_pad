/** 截取提交确认详情，补上本次查验结果印章。 */
export async function captureResultScreenshot(element: HTMLElement, resultStatus: number): Promise<string> {
  const clone = element.cloneNode(true) as HTMLElement
  const sources = element.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>('input, select, textarea')
  const targets = clone.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>('input, select, textarea')
  sources.forEach((source, index) => {
    const target = targets[index]
    if (target) target.value = source.value
  })
  Object.assign(clone.style, {
    position: 'fixed', left: '-10000px', top: '0', width: '1340px', height: 'auto',
    minHeight: '960px', maxWidth: 'none', maxHeight: 'none', transform: 'none', pointerEvents: 'none',
  })
  clone.setAttribute('aria-hidden', 'true')
  clone.querySelectorAll('.dialog-close, .footer-actions').forEach(node => node.remove())
  const form = clone.querySelector<HTMLElement>('.form-box')
  if (form) Object.assign(form.style, { flex: 'none', height: 'auto', overflow: 'visible' })
  const grid = clone.querySelector<HTMLElement>('.form-grid')
  if (grid) grid.style.height = 'auto'
  document.body.appendChild(clone)
  try {
    // 复制浏览器当前已显示的像素，避免同一路径更新后取到其他照片。
    const images = element.querySelectorAll('img')
    const clonedImages = clone.querySelectorAll('img')
    images.forEach((image, index) => {
      if (!image.complete || !image.naturalWidth) throw new Error('照片尚未加载完成，请稍后重试提交')
      const target = clonedImages[index]
      if (!target) return
      const thumbnail = document.createElement('canvas')
      const scale = Math.min(1, 1600 / Math.max(image.naturalWidth, image.naturalHeight))
      thumbnail.width = Math.max(1, Math.round(image.naturalWidth * scale))
      thumbnail.height = Math.max(1, Math.round(image.naturalHeight * scale))
      const context = thumbnail.getContext('2d')
      if (!context) throw new Error('浏览器无法生成结果截图，请重试')
      const isAsset = new URL(image.currentSrc || image.src, location.href).pathname.startsWith('/assets/')
      if (!isAsset) {
        context.fillStyle = '#ffffff'
        context.fillRect(0, 0, thumbnail.width, thumbnail.height)
      }
      context.drawImage(image, 0, 0, thumbnail.width, thumbnail.height)
      target.removeAttribute('srcset')
      target.src = thumbnail.toDataURL(isAsset ? 'image/png' : 'image/jpeg', 0.9)
    })
    const { toCanvas } = await import('html-to-image')
    const canvas = await toCanvas(clone, {
      pixelRatio: 1, skipFonts: true, includeQueryParams: true, backgroundColor: '#ffffff',
      style: { position: 'static', left: '0', top: '0' },
    })
    const context = canvas.getContext('2d')
    if (!context) throw new Error('浏览器无法生成结果截图，请重试')
    const radius = Math.min(canvas.width * 0.105, canvas.height * 0.15)
    context.save()
    context.translate(canvas.width * 0.62, canvas.height * 0.76)
    context.rotate(-Math.PI / 10)
    context.strokeStyle = '#e5232e'
    context.fillStyle = '#e5232e'
    context.lineWidth = 5
    for (const scale of [1, 0.93]) {
      context.beginPath()
      context.arc(0, 0, radius * scale, 0, Math.PI * 2)
      context.stroke()
    }
    context.font = `bold ${radius * (resultStatus === 1 ? 0.53 : 0.7)}px "Microsoft YaHei", "PingFang SC", sans-serif`
    context.textAlign = 'center'
    context.textBaseline = 'middle'
    context.fillText(resultStatus === 1 ? '不合格' : '合格', 0, 0, radius * 1.7)
    context.restore()
    let image = canvas.toDataURL('image/jpeg', 0.85)
    if (image.length > 2_000_000) image = canvas.toDataURL('image/jpeg', 0.6)
    if (image.length > 2_000_000) throw new Error('结果截图过大，请重试')
    return image
  } finally {
    clone.remove()
  }
}
