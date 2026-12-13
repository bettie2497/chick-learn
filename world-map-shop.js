'use strict';

const ChickWorldMapShop = (() => {
  const settingsKey = 'chick-world-shop-v1';
  const defaults = ['chick', 'egg', 'drumstick'];
  const limit = 3;
  const kittyPrice = 5;
  const photos = new Map();
  let galleryPromise;
  let databasePromise;

  function database() {
    if (!databasePromise) {
      databasePromise = new Promise((resolve, reject) => {
        const request = indexedDB.open('chick-world-images', 1);
        request.onupgradeneeded = () => request.result.createObjectStore('maps', {keyPath:'id'});
        request.onsuccess = () => {
          const connection = request.result;
          connection.onversionchange = () => {
            connection.close();
            databasePromise = undefined;
          };
          resolve(connection);
        };
        request.onerror = () => reject(request.error);
        request.onblocked = () => reject(new Error('图库正在另一个窗口更新'));
      }).catch(error => {
        databasePromise = undefined;
        throw error;
      });
    }
    return databasePromise;
  }

  async function loadRecords() {
    const db = await database();
    return new Promise((resolve, reject) => {
      const request = db.transaction('maps').objectStore('maps').getAll();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  async function writeGallery(change) {
    const db = await database();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction('maps', 'readwrite');
      transaction.oncomplete = resolve;
      transaction.onabort = () => reject(transaction.error || new Error('无法更新图库'));
      change(transaction.objectStore('maps'));
    });
  }

  async function readImage(blob, alreadyFitted = false) {
    const url = URL.createObjectURL(blob);
    try {
      const image = await new Promise((resolve, reject) => {
        const candidate = new Image();
        candidate.onload = () => resolve(candidate);
        candidate.onerror = () => reject(new Error('无法读取这张图片'));
        candidate.src = url;
      });
      const size = ChickWorldGlobe.textureSize;
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = size;
      const pen = canvas.getContext('2d');
      if (alreadyFitted) {
        pen.drawImage(image, 0, 0, size, size);
      } else {
        const scale = size * .94 / Math.hypot(image.naturalWidth, image.naturalHeight);
        const width = image.naturalWidth * scale;
        const height = image.naturalHeight * scale;
        pen.drawImage(image, (size - width) / 2, (size - height) / 2, width, height);
      }
      const pixels = pen.getImageData(0, 0, size, size).data;
      if (!pixels.some((value, index) => index % 4 === 3 && value > 8)) throw new Error('图片没有可见内容');
      return {canvas, pixels};
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  function loadGallery() {
    if (!galleryPromise) {
      galleryPromise = loadRecords().then(async records => {
        records.sort((a, b) => a.addedAt - b.addedAt);
        for (const record of records) {
          if (photos.has(record.id)) continue;
          try {
            const image = await readImage(record.blob, true);
            if (!photos.has(record.id)) photos.set(record.id, {...image,name:record.name});
          } catch {
            // A damaged entry must not hide the rest of the warehouse.
          }
        }
      }).catch(error => {
        galleryPromise = undefined;
        throw error;
      });
    }
    return galleryPromise;
  }

  function settings() {
    let saved;
    try {
      saved = JSON.parse(localStorage.getItem(settingsKey));
    } catch {}
    return {
      kittyInWarehouse: saved?.kittyInWarehouse !== false,
      quick: Array.isArray(saved?.quick) ? saved.quick : defaults.slice()
    };
  }

  function label(id) {
    if (id === 'kitty') return 'Kitty';
    return photos.get(id)?.name || ChickWorldGlobe.presets.find(shape=>shape.id === id)?.label || '小鸡';
  }

  function paint(canvas, id, color) {
    const photo = photos.get(id);
    if (photo) {
      const pen = canvas.getContext('2d');
      pen.clearRect(0, 0, canvas.width, canvas.height);
      pen.drawImage(photo.canvas, 0, 0, canvas.width, canvas.height);
    } else {
      ChickWorldGlobe.drawShapeIcon(canvas, id, color);
    }
  }

  function mount(host, bar, mapPage, options) {
    const freeIds = ChickWorldGlobe.presets.map(shape=>shape.id);
    let state = settings();
    let kittyOwned = false;
    let kittyCheck = 0;
    let pending = null;
    let warehouseSelection = null;
    let loadingGallery = true;
    let pendingUpload = false;
    let uploadWorldId;
    const find = selector => host.querySelector(selector);
    host.innerHTML = `
      <section class="wi-catalog" aria-label="商店和仓库" hidden>
        <header class="wi-catalog-header">
          <button type="button" data-back>← 返回地图</button>
          <button type="button" data-delete-shape aria-haspopup="dialog" disabled>删除</button>
        </header>
        <div class="wi-catalog-columns">
          <section aria-labelledby="wiCatalogTitle">
            <h2 id="wiCatalogTitle">商店</h2>
            <div class="wi-catalog-grid" data-stock></div>
          </section>
          <section aria-labelledby="wiWarehouseTitle">
            <h2 id="wiWarehouseTitle">仓库</h2>
            <div class="wi-catalog-grid" data-warehouse></div>
            <p class="wi-empty-warehouse" data-empty></p>
          </section>
        </div>
        <p data-shop-error role="alert" hidden></p>
      </section>
      <dialog class="wi-dialog wi-warehouse-delete" data-delete-dialog aria-labelledby="wiDeleteShapeTitle" closedby="none">
        <h3 id="wiDeleteShapeTitle"></h3>
        <p data-delete-error role="alert" hidden></p>
        <footer class="wi-cancel-first">
          <button type="button" data-cancel-delete autofocus>取消</button>
          <button type="button" data-confirm-delete>确定</button>
        </footer>
      </dialog>
      <dialog class="wi-shop-dialog" data-purchase aria-labelledby="wiPurchaseTitle">
        <h2 id="wiPurchaseTitle">确认花费5鸡蛋</h2>
        <p data-purchase-error role="alert" hidden></p>
        <div class="wi-shop-dialog-actions">
          <button type="button" class="wi-store-cancel" data-cancel-buy autofocus>取消</button>
          <button type="button" class="wi-store-confirm" data-buy>确认</button>
        </div>
      </dialog>
      <dialog class="wi-shop-dialog" data-free aria-labelledby="wiFreeTitle">
        <h2 id="wiFreeTitle">免费外形</h2>
        <div class="wi-dialog-choices" data-free-choices></div>
        <button type="button" class="wi-store-cancel" data-close-free>关闭</button>
      </dialog>
      <dialog class="wi-shop-dialog" data-replace aria-labelledby="wiReplaceTitle">
        <h2 id="wiReplaceTitle">移出一个常用外形</h2>
        <p>常用栏可以放三个。移出的图片和已购图案可以从仓库找回。</p>
        <div class="wi-dialog-choices" data-replace-choices></div>
        <button type="button" class="wi-store-cancel" data-close-replace>取消</button>
      </dialog>`;
    bar.innerHTML = `
      <div class="wi-shape-heading">
        <p class="wi-shape-current" aria-live="polite"></p>
        <button type="button" data-free-button aria-haspopup="dialog">免费外形 ▾</button>
      </div>
      <div class="wi-quick-grid" role="group" aria-label="常用外形">
        <button class="wi-upload" type="button" data-upload aria-label="上传图片" title="上传图片"><span aria-hidden="true">＋</span></button>
        <button type="button" data-house aria-label="打开商店和仓库">
          <svg class="wi-house" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" aria-hidden="true">
            <path d="M3 10.5 12 3l9 7.5V21h-6v-7H9v7H3z"/>
          </svg>
        </button>
      </div>
      <input type="file" accept="image/*" hidden>
      <p data-map-error role="alert" hidden></p>`;
    const catalog = find('.wi-catalog');
    const quickGrid = bar.querySelector('.wi-quick-grid');
    const upload = bar.querySelector('input');
    const uploadButton = bar.querySelector('[data-upload]');
    const house = bar.querySelector('[data-house]');
    const free = find('[data-free]');
    const replace = find('[data-replace]');
    const purchase = find('[data-purchase]');
    const purchaseError = find('[data-purchase-error]');
    const buyButton = find('[data-buy]');
    const cancelBuy = find('[data-cancel-buy]');
    const deleteButton = find('[data-delete-shape]');
    const deleteDialog = find('[data-delete-dialog]');
    const cancelDelete = find('[data-cancel-delete]');
    const confirmDelete = find('[data-confirm-delete]');
    const deleteError = find('[data-delete-error]');
    const quickButtons = defaults.map(() => {
      const button = makeChoice();
      button.dataset.choice = '';
      quickGrid.insertBefore(button, uploadButton);
      return button;
    });

    function makeChoice() {
      const button = document.createElement('button');
      button.type = 'button';
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 56;
      canvas.setAttribute('aria-hidden', 'true');
      button.append(canvas, document.createElement('span'));
      return button;
    }

    function message(text) {
      const box = catalog.hidden ? bar.querySelector('[data-map-error]') : find('[data-shop-error]');
      box.textContent = text;
      box.hidden = !text;
    }

    function saveSettings(changes, reportError = message) {
      try {
        const value = {...settings(), ...changes};
        localStorage.setItem(settingsKey, JSON.stringify(value));
        state = value;
        return true;
      } catch {
        reportError('无法保存外形设置，请检查浏览器存储。');
        return false;
      }
    }

    function allowed(id) {
      return freeIds.includes(id) || (id === 'kitty' && kittyOwned) || photos.has(id);
    }

    function quickIds() {
      return Array.from(new Set([...state.quick.filter(allowed),...defaults])).slice(0,limit);
    }

    function renderBar() {
      const world = options.getSelected();
      bar.hidden = !world;
      if (!world) return;
      const activeShape = allowed(world.mapShape) ? world.mapShape : ChickWorldGlobe.mapShape(world);
      bar.querySelector('.wi-shape-current').textContent = world.name+' · '+label(activeShape);
      for (const [index,id] of quickIds().entries()) {
        const button = quickButtons[index];
        button.querySelector('span').textContent = label(id);
        button.setAttribute('aria-pressed',String(id === activeShape));
        paint(button.querySelector('canvas'),id,world.color);
        button.onclick = () => pick(id, world.id);
      }
    }

    function card(id, action, accessibleName, activate, {purchaseStyle = false, selectable = false} = {}) {
      const item = document.createElement('article');
      item.className = 'wi-catalog-card';
      const preview = document.createElement(selectable ? 'button' : 'div');
      preview.className = 'wi-catalog-preview';
      if (selectable) {
        preview.type = 'button';
        preview.dataset.warehouseSelect = id;
        preview.onclick = () => selectWarehouse(id);
      }
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = ChickWorldGlobe.textureSize;
      const name = label(id);
      if (selectable) {
        canvas.setAttribute('aria-hidden', 'true');
      } else {
        canvas.setAttribute('role','img');
        canvas.setAttribute('aria-label',name);
      }
      paint(canvas,id,options.getSelected()?.color);
      const title = document.createElement(selectable ? 'span' : 'p');
      title.textContent = name;
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = action;
      button.setAttribute('aria-label',accessibleName);
      if (purchaseStyle) button.classList.add('wi-store-confirm');
      button.onclick = activate;
      preview.append(canvas,title);
      item.append(preview,button);
      return item;
    }

    function selectWarehouse(id) {
      warehouseSelection = id;
      deleteButton.disabled = !id;
      for (const button of catalog.querySelectorAll('[data-warehouse-select]')) {
        button.setAttribute('aria-pressed', String(button.dataset.warehouseSelect === id));
      }
    }

    function showCatalog() {
      const kitty = card('kitty', kittyOwned ? '使用' : kittyPrice+'🥚',
        kittyOwned ? '使用已购买的 Kitty' : '花费'+kittyPrice+'鸡蛋购买 Kitty',
        () => {
          if (kittyOwned) useFromCatalog('kitty');
          else {
            showPurchaseError('');
            purchase.showModal();
          }
        }, {purchaseStyle:true});
      find('[data-stock]').replaceChildren(kitty);
      const entries = [...photos.keys()];
      if (kittyOwned && state.kittyInWarehouse) entries.unshift('kitty');
      find('[data-warehouse]').replaceChildren(...entries.map(id=>
        card(id,'使用','使用'+label(id),()=>useFromCatalog(id),{selectable:true})));
      selectWarehouse(entries.includes(warehouseSelection) ? warehouseSelection : null);
      const empty = find('[data-empty]');
      empty.textContent = loadingGallery ? '正在读取图案…' : '还没有图案';
      empty.hidden = entries.length > 0;
    }

    function toggleCatalog(open) {
      mapPage.hidden = open;
      catalog.hidden = !open;
      if (open) {
        state = settings();
        showCatalog();
        refreshKitty();
        find('[data-back]').focus();
      } else {
        warehouseSelection = null;
        house.focus({preventScroll:true});
      }
    }

    function refreshKitty() {
      const request = ++kittyCheck;
      ChickEggWallet.kitty().then(({owned}) => {
        if (request !== kittyCheck || !host.isConnected || kittyOwned === owned) return;
        kittyOwned = owned;
        renderBar();
        if (!catalog.hidden) showCatalog();
      }).catch(()=>{});
    }

    function showPurchaseError(text) {
      purchaseError.textContent = text;
      purchaseError.hidden = !text;
    }

    async function buyKitty() {
      if (!purchase.open || buyButton.disabled) return;
      kittyCheck++;
      cancelBuy.disabled = buyButton.disabled = true;
      showPurchaseError('');
      try {
        const response = await ChickEggWallet.kitty(true);
        if (!host.isConnected) return;
        if (!response.owned) {
          showPurchaseError('鸡蛋不足，需要 '+kittyPrice+' 颗鸡蛋。');
          return;
        }
        kittyOwned = true;
        purchase.close();
        renderBar();
        showCatalog();
        find('[data-stock] button').focus();
      } catch {
        showPurchaseError('暂时无法购买，请稍后再试。');
      } finally {
        cancelBuy.disabled = buyButton.disabled = false;
        if (purchase.open) buyButton.focus();
      }
    }

    function useFromCatalog(id) {
      const world = options.getSelected();
      toggleCatalog(false);
      if (world) pick(id,world.id);
    }

    function showDeleteError(text) {
      deleteError.textContent = text;
      deleteError.hidden = !text;
    }

    async function deleteWarehouseShape() {
      if (!deleteDialog.open || confirmDelete.disabled || !warehouseSelection) return;
      const id = warehouseSelection;
      cancelDelete.disabled = confirmDelete.disabled = true;
      showDeleteError('');
      try {
        if (id === 'kitty') {
          if (!saveSettings({kittyInWarehouse:false}, showDeleteError)) return;
        } else {
          await writeGallery(store=>store.delete(id));
          photos.delete(id);
          options.refreshTextures(id);
        }
        if (!host.isConnected) return;
        warehouseSelection = null;
        deleteDialog.close();
        renderBar();
        showCatalog();
        (find('[data-warehouse-select]') || find('[data-back]')).focus({preventScroll:true});
      } catch {
        showDeleteError('无法删除图案，请重试。');
      } finally {
        cancelDelete.disabled = confirmDelete.disabled = false;
        if (deleteDialog.open) confirmDelete.focus();
      }
    }

    function dialogChoice(id, color, name, action) {
      const button = makeChoice();
      button.className = 'wi-shape-choice';
      button.querySelector('span').textContent = label(id);
      button.setAttribute('aria-label',name);
      paint(button.querySelector('canvas'),id,color);
      button.onclick = action;
      return button;
    }

    function pick(id, worldId) {
      if (!allowed(id) || !host.isConnected || pending) return;
      const current = quickIds();
      if (current.includes(id)) {
        renderAfterApply(worldId,id);
        return;
      }
      const world = options.getWorld(worldId);
      if (!world) return;
      pending = {id,worldId};
      find('[data-replace-choices]').replaceChildren(...[...current,id].map(choice=>{
        const button = dialogChoice(choice,world.color,'移出'+label(choice),()=>finishReplace(choice));
        if (choice === id) button.dataset.new = '';
        return button;
      }));
      replace.showModal();
    }

    function renderAfterApply(worldId,id) {
      if (options.applyShape(worldId,id)) renderBar();
    }

    function finishReplace(removed) {
      const request = pending;
      pending = null;
      replace.close();
      if (!request || !removed || removed === request.id) return;
      const quick = quickIds().map(id=>id === removed ? request.id : id);
      if (saveSettings({quick})) renderAfterApply(request.worldId,request.id);
    }

    async function addPhoto(file, worldId) {
      if (!file || worldId === undefined || pendingUpload) return;
      pendingUpload = true;
      message('');
      try {
        const image = await readImage(file);
        const blob = await new Promise((resolve,reject)=>
          image.canvas.toBlob(result=>result ? resolve(result) : reject(new Error('无法创建图片')), 'image/png'));
        const id = 'photo:'+crypto.randomUUID();
        const name = file.name.replace(/\.[^.]+$/,'').trim().slice(0,64) || '上传图片';
        await writeGallery(store=>store.add({id,name,blob,addedAt:Date.now()}));
        photos.set(id,{...image,name});
        if (!host.isConnected) return;
        if (catalog.hidden) pick(id,worldId);
        else showCatalog();
      } catch {
        if (host.isConnected) message('无法保存这张图片，请检查存储空间或换用 JPG、PNG、WebP。');
      } finally {
        pendingUpload = false;
      }
    }

    house.onclick = () => toggleCatalog(true);
    find('[data-back]').onclick = () => toggleCatalog(false);
    deleteButton.onclick = () => {
      if (!warehouseSelection || deleteDialog.open) return;
      deleteDialog.querySelector('h3').textContent = `真的要删除 ${label(warehouseSelection)} 吗？`;
      showDeleteError('');
      deleteDialog.showModal();
    };
    deleteDialog.addEventListener('cancel',event=>event.preventDefault());
    cancelDelete.onclick = () => deleteDialog.close();
    confirmDelete.onclick = deleteWarehouseShape;
    cancelBuy.onclick = () => purchase.close();
    purchase.addEventListener('cancel',event=>event.preventDefault());
    buyButton.onclick = buyKitty;
    bar.querySelector('[data-free-button]').onclick = () => {
      const world = options.getSelected();
      if (!world) return;
      find('[data-free-choices]').replaceChildren(...freeIds.map(id=>dialogChoice(id,world.color,label(id),()=>{
        free.close();
        pick(id,world.id);
      })));
      free.showModal();
    };
    find('[data-close-free]').onclick = () => free.close();
    find('[data-close-replace]').onclick = () => finishReplace();
    replace.addEventListener('cancel',event=>{
      event.preventDefault();
      finishReplace();
    });
    uploadButton.onclick = () => {
      uploadWorldId = options.getSelected()?.id;
      if (uploadWorldId !== undefined) upload.click();
    };
    upload.addEventListener('change',()=>{
      const file = upload.files?.[0];
      upload.value = '';
      addPhoto(file,uploadWorldId ?? options.getSelected()?.id);
    });
    bar.addEventListener('paste',event=>{
      const file = Array.from(event.clipboardData?.files || []).find(item=>item.type.startsWith('image/'));
      if (file) { event.preventDefault(); addPhoto(file,options.getSelected()?.id); }
    });
    mapPage.addEventListener('dragover',event=>{
      if (Array.from(event.dataTransfer?.types || []).includes('Files')) event.preventDefault();
    });
    mapPage.addEventListener('drop',event=>{
      if (!event.dataTransfer?.files.length) return;
      event.preventDefault();
      const file = Array.from(event.dataTransfer.files).find(item=>item.type.startsWith('image/'));
      addPhoto(file,options.getSelected()?.id);
    });

    renderBar();
    refreshKitty();
    loadGallery().catch(()=>{}).finally(()=>{
      loadingGallery = false;
      if (!host.isConnected) return;
      options.refreshTextures();
      renderBar();
      if (!catalog.hidden) showCatalog();
    });
    return {renderBar};
  }
  return {mount, getTexture:id=>photos.get(id)?.pixels};
})();
