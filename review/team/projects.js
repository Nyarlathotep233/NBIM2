const engine = document.querySelector('select[name=backend]')
function updateLinks() {
  for (const link of document.querySelectorAll('a.project, .pager a')) {
    const url = new URL(link.href)
    url.searchParams.set('backend', engine.value)
    link.href = url
  }
}
engine.addEventListener('change', updateLinks)
window.addEventListener('pageshow', updateLinks)
