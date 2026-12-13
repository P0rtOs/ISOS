const byId = id => document.getElementById(id);
let session;
async function call(path, method = 'GET') {
  const response = await fetch(path, { method, headers: method === 'POST' ? { 'X-CSRF-Token': session.csrf } : {} });
  const data = await response.json();
  if (!response.ok) throw new Error(`HTTP ${response.status}: ${data.error}`);
  return data;
}
function fail(error) { byId('status').textContent = error.message; }
try {
  session = await call('/session');
  byId('anonymous').hidden = true; byId('authenticated').hidden = false;
  byId('welcome').textContent = `Вітаємо, ${session.name}`;
  byId('claims').textContent = JSON.stringify(session.claims, null, 2);
} catch { /* An anonymous first visit is expected. */ }
byId('load').onclick = async () => { try { byId('result').textContent = JSON.stringify(await call('/api/overview'), null, 2); byId('status').textContent = 'Захищений API: HTTP 200'; } catch (error) { fail(error); } };
byId('expense').onclick = async () => { try { byId('result').textContent = JSON.stringify(await call('/api/expense', 'POST'), null, 2); byId('status').textContent = 'Витрату створено: HTTP 201'; } catch (error) { fail(error); } };
byId('logout').onclick = async () => { try { location.assign((await call('/auth/logout', 'POST')).logoutUrl); } catch (error) { fail(error); } };
byId('cors').onclick = async () => {
  try { const response = await fetch('http://localhost:8480/api/users/health'); byId('cors-result').textContent = `CORS дозволяє браузеру прочитати відповідь: HTTP ${response.status}. Приватні маршрути додатково вимагають JWT.`; }
  catch { byId('cors-result').textContent = 'Браузер відхилив CORS або API недоступний.'; }
};
