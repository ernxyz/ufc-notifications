/** Local UI preferences. */
class Prefs {
  hideResults = $state(localStorage.getItem('fna.hideResults') === '1')
  toggleResults() {
    this.hideResults = !this.hideResults
    localStorage.setItem('fna.hideResults', this.hideResults ? '1' : '0')
  }
}
export const prefs = new Prefs()

/** Lightweight toast messages. */
interface Toast {
  id: number
  text: string
  tone: 'info' | 'error' | 'success'
}
class Toasts {
  items = $state<Toast[]>([])
  #id = 0
  show(text: string, tone: Toast['tone'] = 'info', ms = 3500) {
    const id = ++this.#id
    this.items.push({ id, text, tone })
    setTimeout(() => (this.items = this.items.filter((t) => t.id !== id)), ms)
  }
}
export const toasts = new Toasts()
