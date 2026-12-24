const key = process.env.CJ_KEY;
const h = {Authorization: 'Bearer ' + key, 'Content-Type': 'application/json'};
(async () => {
  const job = {
    title: 'ashare-day-replay',
    url: 'https://api.github.com/repos/Dragontxl/ashareplayback/actions/workflows/day-replay.yml/dispatches',
    enabled: true,
    saveResponses: true,
    type: 0,
    requestTimeout: 30,
    redirectSuccess: false,
    folderId: 0,
    requestMethod: 1,
    extendedData: {
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: 'Bearer ' + process.env.GH_PAT,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ref: 'main', inputs: {auto_add: 'true'}}),
    },
    schedule: {
      timezone: 'Asia/Shanghai',
      hours: [15],
      minutes: [6],
      mdays: [-1],
      months: [-1],
      wdays: [1, 2, 3, 4, 5],
      expiresAt: 0,
    },
    notification: {
      onFailure: false,
      onFailureCount: 1,
      onSuccess: false,
      onDisable: false,
      onSslCertExpiry: false,
      onSslCertExpirySeconds: 604800,
      mode: 1,
      selectedChannels: [],
    },
    auth: {enable: false, user: '', password: ''},
  };
  const r = await fetch('https://api.cron-job.org/jobs', {method: 'PUT', headers: h, body: JSON.stringify({job})});
  console.log('status', r.status);
  console.log(await r.text());
})().catch((e) => console.log('ERR', e.message));
