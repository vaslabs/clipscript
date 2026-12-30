/** True if the server has a newer app than this page, whose parts are then gone. */
export async function isOutdated(): Promise<boolean> {
  const script = document.querySelector('script[type=module][src]')?.getAttribute('src')
  try {
    const answer = await fetch(location.pathname, { cache: 'no-store' })
    return answer.ok && script !== undefined && script !== null && !(await answer.text()).includes(script)
  } catch { return false }
}
