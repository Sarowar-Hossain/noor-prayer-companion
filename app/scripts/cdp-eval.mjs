const expression = process.argv.slice(2).join(' ').trim()
if (!expression) throw new Error('Provide a JavaScript expression to evaluate in the isolated Noor dashboard.')

const targets = await fetch('http://127.0.0.1:9222/json').then(response => {
  if (!response.ok) throw new Error(`Debugging target request failed: ${response.status}`)
  return response.json()
})
const targetKind = process.env.NOOR_CDP_TARGET === 'widget' ? 'widget' : 'main'
const page = targets.find(target => {
  if (target.type !== 'page') return false
  const url = new URL(target.url)
  if (url.origin !== 'http://tauri.localhost') return false
  return targetKind === 'widget' ? url.hash === '#/widget' : url.pathname === '/'
})
if (!page) throw new Error(`The isolated Noor ${targetKind} target is not available on loopback port 9222.`)

const socket = new WebSocket(page.webSocketDebuggerUrl)
await new Promise((resolve, reject) => {
  const timeout = setTimeout(() => reject(new Error('WebView2 debugging connection timed out.')), 5000)
  socket.addEventListener('open', () => { clearTimeout(timeout); resolve() }, { once: true })
  socket.addEventListener('error', () => { clearTimeout(timeout); reject(new Error('WebView2 debugging connection failed.')) }, { once: true })
})

let nextId = 1
const pending = new Map()
socket.addEventListener('message', event => {
  const message = JSON.parse(event.data)
  if (!message.id || !pending.has(message.id)) return
  const { resolve, reject } = pending.get(message.id)
  pending.delete(message.id)
  if (message.error) reject(new Error(message.error.message))
  else resolve(message.result)
})

const result = await new Promise((resolve, reject) => {
  const id = nextId++
  const timeout = setTimeout(() => {
    pending.delete(id)
    reject(new Error('WebView2 evaluation timed out.'))
  }, 10000)
  pending.set(id, {
    resolve: value => { clearTimeout(timeout); resolve(value) },
    reject: error => { clearTimeout(timeout); reject(error) },
  })
  socket.send(JSON.stringify({
    id,
    method: 'Runtime.evaluate',
    params: { expression, returnByValue: true, awaitPromise: true, userGesture: true },
  }))
}).finally(() => socket.close())

if (result.exceptionDetails) {
  throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text ?? 'WebView2 evaluation failed.')
}
console.log(JSON.stringify(result.result?.value ?? null, null, 2))
