const status = document.getElementById('demoAvailability')
try {
  const response = await fetch('/api?action=demoTable')
  if (!response.ok) throw new Error('Could not check demo table access.')
  const { url } = await response.json()
  if (url) {
    const link = document.getElementById('demoDine')
    link.href = url
    link.hidden = false
    status.textContent = ''
  } else {
    status.textContent = 'No demo table is configured for this environment.'
  }
} catch (error) { status.textContent = error.message }
