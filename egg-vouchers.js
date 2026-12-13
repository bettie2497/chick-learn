'use strict';

const ChickEggWallet = (() => {
  let connection, visitorLogin;
  let balance = '0';
  let version = 0;

  function configuration(){
    return {
      url:document.querySelector('meta[name="chick-egg-supabase-url"]')?.content,
      key:document.querySelector('meta[name="chick-egg-publishable-key"]')?.content
    };
  }

  function connect(){
    if (connection) return connection;
    const {url,key} = configuration();
    if (!url || !key) return Promise.reject(new Error('The egg wallet is not configured'));
    connection = new Promise((resolve,reject) => {
      if (window.supabase?.createClient) {
        resolve();
        return;
      }
      const sdk = document.createElement('script');
      sdk.src = 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0/dist/umd/supabase.js';
      sdk.integrity = 'sha384-52qrr4g2otI6DO3GY9aVkrMvpcIQmZsUFXzMF3SqV/x7cWDxfdXmNBaNj1lio1MV';
      sdk.crossOrigin = 'anonymous';
      sdk.onload = resolve;
      sdk.onerror = () => { sdk.remove(); reject(new Error('Unable to load the egg wallet SDK')); };
      document.head.append(sdk);
    }).then(() => ({
      previousOwner:window.supabase.createClient(url,key,{auth:{
        storageKey:'chick-egg-owner',flowType:'pkce',detectSessionInUrl:false
      }}),
      visitor:window.supabase.createClient(url,key,{auth:{
        storageKey:'chick-egg-visitor',detectSessionInUrl:false
      }})
    })).catch(error => {
      connection = null;
      throw error;
    });
    return connection;
  }

  function result(response){
    if (response.error) throw response.error;
    return response.data;
  }

  async function getAccount(createVisitor = false){
    const {previousOwner,visitor} = await connect();
    // Keep existing wallets usable for redemption after retiring public sign-in.
    const previousSession = await previousOwner.auth.getSession();
    if (previousSession.data?.session) return previousOwner;

    let {session} = result(await visitor.auth.getSession());
    if (!session && createVisitor) {
      visitorLogin ||= visitor.auth.signInAnonymously().then(result).finally(() => { visitorLogin=null; });
      session = (await visitorLogin).session;
      if (!session) throw new Error('Visitor sign-in did not return a session');
    }
    return session ? visitor : null;
  }

  function formatAmount(value){
    return BigInt(value).toLocaleString('zh-CN');
  }

  function message(element,text,error = false){
    element.textContent = text;
    element.toggleAttribute('data-error',error);
  }

  function updateBalance(value){
    balance = value;
    const formatted = formatAmount(value);
    for (const element of document.querySelectorAll('[data-chick-egg-count]')) element.textContent = formatted;
    document.getElementById('islandEggs').setAttribute('aria-label','鸡蛋 '+formatted+' 颗，打开鸡蛋券');
  }

  async function refresh(){
    const request = ++version;
    const api = await getAccount();
    const next = api ? result(await api.rpc('chick_egg_wallet')).balance : '0';
    if (request === version) updateBalance(next);
  }

  async function kitty(buy = false){
    const request = ++version;
    const api = await getAccount();
    if (!api) return {status:buy ? 'insufficient' : 'available', owned:false};
    const next = result(await api.rpc('chick_egg_kitty',{p_buy:buy}));
    if (buy) version++;
    if (buy || request === version) updateBalance(next.balance);
    return next;
  }

  async function worldShapeCatalog(){
    const api = (await getAccount()) || (await connect()).visitor;
    return result(await api.rpc('chick_shape_catalog'));
  }

  async function worldShapeArt(id){
    const {visitor} = await connect();
    return result(await visitor.rpc('chick_shape_art',{p_id:id}));
  }

  async function buyWorldShape(id, free){
    const api = await getAccount(free);
    if (!api) return {status:'insufficient',owned:false};
    const response = result(await api.rpc('chick_shape_buy',{p_id:id}));
    if (response.balance !== undefined) {
      version++;
      updateBalance(response.balance);
    }
    return response;
  }

  function show(panel){
    panel.innerHTML = `<div class="egg-wallet">
      <div class="egg-session">
        <output class="egg-balance" aria-label="鸡蛋数量"><span aria-hidden="true">🥚</span> <span data-chick-egg-count></span></output>
      </div>
      <p id="egg-auth-status" class="egg-message" role="status"></p>
      <section class="egg-redeem" aria-labelledby="egg-redeem-title">
        <h2 id="egg-redeem-title">兑换鸡蛋券</h2>
        <form id="egg-redeem-form">
          <label>券码<input name="code" placeholder="输入收到的券码" autocomplete="off" autocapitalize="characters" spellcheck="false" required></label>
          <button class="egg-redeem-action" type="submit">兑换</button>
        </form>
        <p class="egg-message" id="egg-redeem-status" role="status"></p>
      </section>
    </div>`;

    const authStatus = panel.querySelector('#egg-auth-status');
    const redeem = panel.querySelector('#egg-redeem-form');
    const status = panel.querySelector('#egg-redeem-status');
    const button = redeem.querySelector('button');
    updateBalance(balance);
    refresh().catch(() => message(authStatus,'暂时无法连接鸡蛋券服务，请稍后再试',true));

    redeem.onsubmit = async event => {
      event.preventDefault();
      if (button.disabled) return;
      const code = redeem.elements.code.value.toUpperCase().replace(/[\s-]/g,'');
      if (!/^EGG[0-9A-F]{20}$/.test(code)) {
        message(status,'找不到这张券，请核对券码',true);
        return;
      }

      button.disabled = true;
      message(status,'');
      try {
        const api = await getAccount(true);
        const response = result(await api.rpc('chick_egg_redeem',{p_code:code}));
        if (response.balance !== undefined) {
          version++;
          updateBalance(response.balance);
        }
        if (response.status === 'ok') {
          redeem.reset();
          message(status,'兑换成功，获得 '+formatAmount(response.amount)+' 颗鸡蛋');
        } else {
          message(status,response.status === 'used' ? '这张券已经兑换过了' : '找不到这张券，请核对券码',true);
        }
      } catch {
        message(status,'暂时无法兑换，请稍后再试',true);
      } finally {
        button.disabled = false;
      }
    };
  }

  function start(){
    document.getElementById('islandEggs').onclick = () => {location.hash='eggs';};
    const url = new URL(location.href);
    const oldLogin = url.searchParams.has('egg_login');
    if (oldLogin || url.hash === '#eggs-admin') {
      if (oldLogin) {
        url.searchParams.delete('egg_login');
        url.searchParams.delete('code');
      }
      url.hash = 'eggs';
      history.replaceState(null,'',url);
    }
    if (url.hash !== '#eggs' && configuration().url) refresh().catch(() => {});
  }

  return {start,show,kitty,worldShapeCatalog,worldShapeArt,buyWorldShape};
})();
