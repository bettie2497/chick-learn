'use strict';

const ChickEggWallet = (() => {
  const pageSize = 5;
  let connection, visitorLogin, issueRequest;
  let version = 0;
  let wallet = {balance:'0',can_issue:false,batch:null,named:false};
  let currentView;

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
      owner:window.supabase.createClient(url,key,{auth:{
        storageKey:'chick-egg-owner',flowType:'pkce',detectSessionInUrl:true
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
    const {owner,visitor} = await connect();
    if (result(await owner.auth.getSession()).session) return {api:owner,named:true};

    let {session} = result(await visitor.auth.getSession());
    if (!session && createVisitor) {
      visitorLogin ||= visitor.auth.signInAnonymously().then(result).finally(() => { visitorLogin=null; });
      session = (await visitorLogin).session;
      if (!session) throw new Error('Visitor sign-in did not return a session');
    }
    return {api:session ? visitor : null,named:false};
  }

  function formatAmount(value){
    return BigInt(value).toLocaleString('zh-CN');
  }

  function message(element,text,error = false){
    element.textContent = text;
    element.toggleAttribute('data-error',error);
  }

  function updateBalance(value){
    wallet.balance = value;
    const formatted = formatAmount(value);
    for (const element of document.querySelectorAll('[data-chick-egg-count]')) element.textContent = formatted;
    document.getElementById('islandEggs').setAttribute('aria-label','鸡蛋 '+formatted+' 颗，打开鸡蛋券');
  }

  function showRole(view){
    if (!view?.root.isConnected) return;
    view.issuePanel.hidden = !wallet.can_issue;
    view.signIn.hidden = !view.admin || wallet.named;
    view.signOut.hidden = !wallet.named;
    view.notice.hidden = !view.admin || !wallet.named || wallet.can_issue;
  }

  async function refresh(view = currentView){
    const request = ++version;
    const {api,named} = await getAccount();
    const next = api ? result(await api.rpc('chick_egg_wallet')) : {balance:'0',can_issue:false,batch:null};
    if (request !== version) return;
    wallet = {...next,named};
    updateBalance(next.balance);
    showRole(view);
    if (view?.root.isConnected && next.can_issue && next.batch) await showBatch(view,next.batch);
  }

  async function act(button,statusNode,operation,fallback){
    if (button.disabled) return;
    button.disabled = true;
    message(statusNode,'');
    try {
      await operation();
    } catch {
      message(statusNode,fallback,true);
    } finally {
      button.disabled = false;
    }
  }

  async function copyCode(element,statusNode){
    try {
      await navigator.clipboard.writeText(element.textContent);
      message(statusNode,'券码已复制');
    } catch {
      const range = document.createRange();
      range.selectNodeContents(element);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      message(statusNode,'已选中券码，可手动复制');
    }
  }

  async function showBatch(view,batch,offset = 0){
    const request = ++view.pageVersion;
    const {api} = await getAccount();
    const codes = result(await api.rpc('chick_egg_batch_page',{p_batch:batch.id,p_offset:offset}));
    if (!view.root.isConnected || request !== view.pageVersion || !wallet.can_issue) return;

    view.batch = batch;
    view.offset = offset;
    const total = Number(batch.quantity);
    const end = offset+codes.length;
    view.summary.textContent = batch.quantity+' 张 · 每张 '+formatAmount(batch.amount)+' 颗'+
      (total > pageSize ? ' · 第 '+(offset+1)+'–'+end+' 张' : '');
    view.prev.disabled = offset === 0;
    view.next.disabled = end >= total;
    view.pages.hidden = total <= pageSize;
    view.results.hidden = false;
    const rows = document.createDocumentFragment();
    for (const voucher of codes) {
      const row = document.createElement('li');
      const code = document.createElement('code');
      code.textContent = 'EGG-'+voucher.code.slice(3).match(/.{1,4}/g).join('-');
      row.append(code);
      if (voucher.used) {
        const status = document.createElement('span');
        status.textContent = '已兑换';
        row.append(status);
      } else {
        const copy = document.createElement('button');
        copy.type = 'button';
        copy.textContent = '复制';
        copy.setAttribute('aria-label','复制券码 '+code.textContent);
        copy.onclick = () => copyCode(code,view.issueStatus);
        row.append(copy);
      }
      rows.append(row);
    }
    view.codes.replaceChildren(rows);
  }

  function show(panel,admin){
    panel.innerHTML = `<div class="egg-wallet">
      <div class="egg-session">
        <output class="egg-balance" aria-label="鸡蛋数量"><span aria-hidden="true">🥚</span> <span data-chick-egg-count></span></output>
        <button id="egg-owner-login" type="button" hidden>站主登录</button>
        <button id="egg-owner-logout" type="button" hidden>退出登录</button>
      </div>
      <p id="egg-owner-notice" role="status" hidden>这个账号没有发券权限。</p>
      <p id="egg-auth-status" class="egg-message" role="status"></p>
      <section class="egg-redeem" aria-labelledby="egg-redeem-title">
        <h2 id="egg-redeem-title">兑换鸡蛋券</h2>
        <form id="egg-redeem-form">
          <label>券码<input name="code" placeholder="输入收到的券码" autocomplete="off" autocapitalize="characters" spellcheck="false" required></label>
          <button class="egg-redeem-action" type="submit">兑换</button>
        </form>
        <p class="egg-message" id="egg-redeem-status" role="status"></p>
      </section>
      <section class="egg-issue" id="egg-issue-panel" aria-labelledby="egg-issue-title" hidden>
        <h2 id="egg-issue-title">生成鸡蛋券</h2>
        <form id="egg-issue-form">
          <label>生成几张券<input name="quantity" type="number" inputmode="numeric" min="1" step="1" value="3" required></label>
          <label>每张几颗蛋<input name="amount" type="text" inputmode="numeric" pattern="[0-9]+" value="5" required></label>
          <button class="egg-issue-action" type="submit">生成券码</button>
        </form>
        <p class="egg-message" id="egg-issue-status" role="status"></p>
        <div id="egg-results" class="egg-results" hidden>
          <div class="egg-result-head">
            <p id="egg-result-summary"></p>
            <div id="egg-pages" hidden>
              <button id="egg-prev" type="button" aria-label="上一页券码">←</button>
              <button id="egg-next" type="button" aria-label="下一页券码">→</button>
            </div>
          </div>
          <ul id="egg-codes" class="egg-codes"></ul>
        </div>
      </section>
    </div>`;

    const take = id => panel.querySelector('#egg-'+id);
    const authStatus = take('auth-status');
    const redeem = take('redeem-form'), issue = take('issue-form');
    const view = {
      root:panel.firstElementChild, admin, issuePanel:take('issue-panel'),
      signIn:take('owner-login'), signOut:take('owner-logout'), notice:take('owner-notice'),
      issueStatus:take('issue-status'), results:take('results'), summary:take('result-summary'),
      codes:take('codes'), pages:take('pages'), prev:take('prev'), next:take('next'), pageVersion:0
    };
    currentView = view;
    updateBalance(wallet.balance);
    showRole(view);
    refresh(view).catch(() => message(authStatus,'暂时无法连接鸡蛋券服务，请稍后再试',true));

    view.signIn.onclick = () => act(view.signIn,authStatus,async () => {
      const {owner} = await connect();
      const returnTo = new URL('./?egg_login=1',location.href);
      result(await owner.auth.signInWithOAuth({provider:'github',options:{redirectTo:returnTo.href}}));
    },'GitHub 登录暂时不可用，请稍后再试');
    view.signOut.onclick = () => act(view.signOut,authStatus,async () => {
      const {owner} = await connect();
      result(await owner.auth.signOut({scope:'local'}));
      version++;
      view.pageVersion++;
      issueRequest = null;
      wallet = {balance:'0',can_issue:false,batch:null,named:false};
      updateBalance('0');
      showRole(view);
      view.results.hidden = true;
      view.codes.replaceChildren();
      await refresh(view);
    },'暂时无法退出，请稍后再试');

    redeem.onsubmit = event => {
      event.preventDefault();
      const code = redeem.elements.code.value.toUpperCase().replace(/[\s-]/g,'');
      const status = take('redeem-status');
      if (!/^EGG[0-9A-F]{20}$/.test(code)) {
        message(status,'找不到这张券，请核对券码',true);
        return;
      }
      act(redeem.querySelector('button'),status,async () => {
        const {api} = await getAccount(true);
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
        if (view.batch && wallet.can_issue) await showBatch(view,view.batch,view.offset).catch(() => {});
      },'暂时无法兑换，请稍后再试');
    };

    issue.onsubmit = event => {
      event.preventDefault();
      const button = issue.querySelector('button');
      if (!wallet.can_issue || button.disabled) return;
      const quantity = issue.elements.quantity.valueAsNumber;
      const amount = issue.elements.amount.value.trim().replace(/^0+/,'');
      if (!Number.isSafeInteger(quantity) || quantity < 1 || !/^[1-9][0-9]*$/.test(amount)) {
        message(view.issueStatus,'张数和每张的鸡蛋数都要填写正整数',true);
        return;
      }
      if (!issueRequest || issueRequest.quantity !== quantity || issueRequest.amount !== amount) {
        issueRequest = {id:crypto.randomUUID(),quantity,amount};
      }
      const request = issueRequest;
      act(button,view.issueStatus,async () => {
        const {api} = await getAccount();
        const batch = result(await api.rpc('chick_egg_issue',{
          p_request:request.id,p_quantity:request.quantity,p_amount:request.amount
        }));
        version++;
        wallet.batch = batch;
        try {
          await showBatch(view,batch);
        } catch {
          message(view.issueStatus,'券已生成，暂时无法读取券码。可以重试读取这一批。',true);
          return;
        }
        issueRequest = null;
        message(view.issueStatus,'已生成 '+batch.quantity+' 张鸡蛋券');
      },'暂时无法生成，请用相同的张数和面值重试');
    };

    view.prev.onclick = () => showBatch(view,view.batch,Math.max(0,view.offset-pageSize))
      .catch(() => message(view.issueStatus,'暂时无法加载券码',true));
    view.next.onclick = () => showBatch(view,view.batch,view.offset+pageSize)
      .catch(() => message(view.issueStatus,'暂时无法加载券码',true));
  }

  function start(){
    document.getElementById('islandEggs').onclick = () => {location.hash='eggs';};
    const url = new URL(location.href);
    if (url.searchParams.has('egg_login')) {
      url.searchParams.delete('egg_login');
      url.hash = 'eggs-admin';
      history.replaceState(null,'',url);
    }
    if (configuration().url) refresh().catch(() => {});
  }

  return {start,show};
})();
