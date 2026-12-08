// Deploy as a Google Apps Script web app. Set SPREADSHEET_ID and WEBHOOK_SECRET
// in Script Properties, and use the same secret on the local server.
function doPost(request) {
  var json = function (data) {
    return ContentService.createTextOutput(JSON.stringify(data))
      .setMimeType(ContentService.MimeType.JSON)
  }
  var properties = PropertiesService.getScriptProperties()
  var secret = properties.getProperty('WEBHOOK_SECRET')
  var record
  try {
    record = JSON.parse(request.postData.contents)
  } catch (error) {
    return json({ ok: false })
  }
  if (!secret || record.secret !== secret || !/^[a-f0-9-]{36}$/.test(record.id)
      || typeof record.song !== 'string' || !record.song.trim() || record.song.length > 240) {
    return json({ ok: false })
  }
  var created = new Date(record.created)
  if (isNaN(created.getTime())) return json({ ok: false })

  var lock = LockService.getScriptLock()
  lock.waitLock(8000)
  try {
    var spreadsheet = SpreadsheetApp.openById(properties.getProperty('SPREADSHEET_ID'))
    var sheet = spreadsheet.getSheetByName('Заявки')
    if (!sheet) {
      sheet = spreadsheet.insertSheet('Заявки')
      sheet.appendRow(['Дата и время (МСК)', 'Исполнитель и название песни', 'ID'])
      sheet.hideColumns(3)
    }
    var exists = sheet.getRange('C:C').createTextFinder(record.id).matchEntireCell(true).findNext()
    if (!exists) {
      var time = Utilities.formatDate(created, 'Europe/Moscow', 'dd.MM.yyyy HH:mm:ss')
      sheet.appendRow([time, "'" + record.song, record.id])
      SpreadsheetApp.flush()
    }
    return json({ ok: true })
  } finally {
    lock.releaseLock()
  }
}
