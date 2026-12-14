/**
 * F5Bot → getloro.app/reddit. Runs inside Radek's Gmail as a Google Apps
 * Script (script.google.com), every 15 minutes, on Google's servers: the Mac
 * can be off.
 *
 * It sends each F5Bot alert email to /api/reddit/ingest, which drafts a reply
 * for every thread in it. A sent email gets the Gmail label "loro-radar" and
 * leaves the inbox. If the site answers with an error, the email stays
 * unlabelled and goes again on the next run.
 *
 * SETUP (once):
 *  1. script.google.com → New project → paste this file over Code.gs.
 *  2. Project Settings (gear) → Script Properties → add
 *     RADAR_SECRET = the same value as RADAR_INGEST_SECRET on Vercel.
 *  3. Pick `install` in the function menu → Run → allow access to Gmail.
 *     That creates the 15-minute trigger. Run `run` once to send what's waiting.
 */

var ENDPOINT = 'https://www.getloro.app/api/reddit/ingest';
var LABEL = 'loro-radar';

function run() {
  var secret = PropertiesService.getScriptProperties().getProperty('RADAR_SECRET');
  if (!secret) throw new Error('Set RADAR_SECRET in Project Settings → Script Properties.');
  var label = GmailApp.getUserLabelByName(LABEL) || GmailApp.createLabel(LABEL);
  var threads = GmailApp.search('from:f5bot.com -label:' + LABEL + ' newer_than:14d', 0, 20);
  for (var i = 0; i < threads.length; i++) {
    var messages = threads[i].getMessages();
    for (var j = 0; j < messages.length; j++) {
      var m = messages[j];
      var res = UrlFetchApp.fetch(ENDPOINT, {
        method: 'post',
        contentType: 'application/json',
        headers: { 'x-radar-secret': secret },
        payload: JSON.stringify({ id: m.getId(), subject: m.getSubject(), text: m.getPlainBody(), html: m.getBody() }),
        muteHttpExceptions: true,
      });
      console.log(m.getSubject() + ' → ' + res.getResponseCode() + ' ' + res.getContentText().slice(0, 300));
      if (res.getResponseCode() !== 200) return; // try this email again next run
    }
    threads[i].addLabel(label);
    threads[i].moveToArchive();
  }
}

function install() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'run') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('run').timeBased().everyMinutes(15).create();
}
