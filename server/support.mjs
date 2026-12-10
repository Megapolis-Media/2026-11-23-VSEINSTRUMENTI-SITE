export async function configureSupport({ production }) {
  const { SUPPORT_API_KEY: apiKey, SUPPORT_SITE_ORIGIN: siteOrigin } = process.env
  if (!apiKey?.trim()) return null

  const supportUrl = process.env.SUPPORT_API_URL || 'https://help.megapolis.media/websites'
  try {
    if (!siteOrigin || (production && [siteOrigin, supportUrl].some(url => new URL(url).protocol !== 'https:'))) {
      throw new Error('Invalid support URLs')
    }
    const { buildSiteAdapter } = await import('./support-adapter.mjs')
    const adapter = await buildSiteAdapter({
      apiKey,
      siteOrigin,
      supportUrl,
      siteName: process.env.SUPPORT_SITE_NAME || 'ВИ FM'
    })
    await adapter.ready()
    return adapter
  } catch {
    console.warn('Поддержка отключена. Проверьте конфигурацию и зависимости серверного моста.')
    return null
  }
}

export async function registerSupport(adapter) {
  try {
    const { domain } = await adapter.registerDomain()
    if (domain?.status === 'healthy') console.info('Домен ВИ FM подтверждён в Megapolis Support.')
    else console.warn('Megapolis Support не подтвердил домен. Проверьте доступность моста в рабочем месте поддержки.')
  } catch {
    console.warn('Не удалось зарегистрировать домен в Megapolis Support. Проверьте ключ и доступность платформы.')
  }
}
