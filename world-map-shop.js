'use strict';

const ChickWorldMapShop = (() => {
  const settingsKey = 'chick-world-shop-preview-v1';
  const defaults = ['chick', 'egg', 'drumstick'];
  const limit = 3;
  const adminPreview = document.querySelector('meta[name="chick-admin-preview"]')?.content === 'true';
  const products = new Map([['kitty',{name:'Kitty',price:'5'}]]);
  // Use known palettes when a device renders small details or similar hues as one color.
  const multicolorEmoji = new Set(['🍎','🍏','🥥','🍑','🥨','🧀','🍣','🧁','🍭','🍩','🍰']);
  for (const [key,emoji,name] of [
    ['cloud','☁️','云朵'], ['red-apple','🍎','红苹果'], ['green-apple','🍏','青苹果'], ['coconut','🥥','椰子'],
    ['peach','🍑','桃子'], ['croissant','🥐','牛角包'], ['pretzel','🥨','蝴蝶饼'], ['bagel','🥯','贝果'],
    ['cheese','🧀','奶酪'], ['bread','🍞','面包'], ['sushi','🍣','寿司'], ['cupcake','🧁','纸杯蛋糕'],
    ['lollipop','🍭','棒棒糖'], ['doughnut','🍩','甜甜圈'], ['cake','🍰','蛋糕']
  ]) products.set('shop:'+key,{name,emoji,price:'15'});
  const photos = new Map();
  const remoteOwned = new Set();
  const imageLoads = new Map();
  let catalogRequest;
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

  function emojiTexture(emoji) {
    const size = ChickWorldGlobe.textureSize;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const pen = canvas.getContext('2d');
    pen.font = '190px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif';
    pen.textAlign = 'center';
    pen.textBaseline = 'middle';
    pen.fillText(emoji,size/2,size/2,size*.85);
    const pixels = pen.getImageData(0,0,size,size).data;
    const bounds = ChickWorldGlobe.artworkBounds(pixels);
    const glyph = emoji.replace(/[\uFE0E\uFE0F]/gu,'');
    return {canvas,pixels,bounds,whitePin:multicolorEmoji.has(glyph) || hasMultipleColors(pixels)};
  }

  function texture(id) {
    if (photos.has(id)) return photos.get(id);
    const product = products.get(id);
    if (product?.emoji && !product.canvas) Object.assign(product,emojiTexture(product.emoji));
    return product?.canvas ? product : undefined;
  }

  function hasMultipleColors(pixels) {
    const hues = new Uint32Array(36);
    let visible = 0;
    let dark = 0;
    let light = 0;
    for (let i=0; i<pixels.length; i+=4) {
      if (pixels[i+3] < 180) continue;
      visible++;
      const red = pixels[i], green = pixels[i+1], blue = pixels[i+2];
      const max = Math.max(red,green,blue);
      const chroma = max - Math.min(red,green,blue);
      if (chroma < 22 || chroma/max < .18 || max < 38) {
        if (max < 95) dark++;
        else if (max > 165) light++;
        continue;
      }
      const hue = max === red ? (green-blue)/chroma : max === green ? 2+(blue-red)/chroma : 4+(red-green)/chroma;
      hues[Math.floor((hue+6)%6*6)]++;
    }
    const minimum = Math.max(8, Math.ceil(visible*.004));
    const hasColor = hues.reduce((total,count)=>total+count,0) >= minimum;
    const hasDark = dark >= minimum, hasLight = light >= minimum;
    if (!hasColor) return hasDark && hasLight;
    if (hasDark || hasLight) return true;
    const dominant = hues.indexOf(Math.max(...hues));
    let other = 0;
    for (const [hue,count] of hues.entries()) {
      const distance = Math.abs(hue-dominant);
      if (Math.min(distance,36-distance) >= 2) other += count;
    }
    return other >= minimum;
  }

  function loadGallery() {
    if (!galleryPromise) {
      galleryPromise = loadRecords().then(async records => {
        records.sort((a, b) => a.addedAt - b.addedAt);
        for (const record of records) {
          if (photos.has(record.id) || products.has(record.id)) continue;
          try {
            if (record.kind === 'catalog') {
              if (!adminPreview) continue;
              const product = {name:record.name,price:record.price};
              if (record.emoji) product.emoji = record.emoji;
              else {
                const image = await readImage(record.blob,true);
                Object.assign(product,image,{whitePin:hasMultipleColors(image.pixels)});
              }
              products.set(record.id,product);
            } else {
              const image = await readImage(record.blob,true);
              if (!photos.has(record.id)) photos.set(record.id,{...image,name:record.name,whitePin:true});
            }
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
      owned: saved?.owned === true,
      kittyInWarehouse: saved?.kittyInWarehouse !== false,
      ownedShapes: Array.isArray(saved?.ownedShapes) ? saved.ownedShapes : [],
      hiddenShapes: Array.isArray(saved?.hiddenShapes) ? saved.hiddenShapes : [],
      quick: Array.isArray(saved?.quick) ? saved.quick : defaults.slice()
    };
  }

  function label(id) {
    return products.get(id)?.name || photos.get(id)?.name || ChickWorldGlobe.presets.find(shape=>shape.id === id)?.label || '小鸡';
  }

  function paint(canvas, id, color) {
    const photo = texture(id);
    if (photo) {
      const pen = canvas.getContext('2d');
      pen.clearRect(0, 0, canvas.width, canvas.height);
      pen.drawImage(photo.canvas, 0, 0, canvas.width, canvas.height);
    } else if (!products.has(id) || id === 'kitty') {
      ChickWorldGlobe.drawShapeIcon(canvas, id, color);
    }
  }

  function loadRemoteCatalog() {
    if (!catalogRequest) {
      catalogRequest = ChickEggWallet.worldShapeCatalog().then(entries=>{
        for (const {id,name,price,emoji,owned} of entries) {
          const product = products.get(id) || {};
          Object.assign(product,{name,price,emoji,remote:true});
          products.set(id,product);
          if (owned) remoteOwned.add(id);
        }
      }).finally(()=>{ catalogRequest = undefined; });
    }
    return catalogRequest;
  }

  function loadProductImage(id) {
    const product = products.get(id);
    if (!product?.remote || product.emoji || product.canvas) return;
    if (!imageLoads.has(id)) {
      imageLoads.set(id,ChickEggWallet.worldShapeArt(id).then(async base64=>{
        if (!base64) return;
        const bytes = Uint8Array.from(atob(base64),character=>character.charCodeAt(0));
        const image = await readImage(new Blob([bytes],{type:'image/png'}),true);
        Object.assign(product,image,{whitePin:hasMultipleColors(image.pixels)});
      }).finally(()=>imageLoads.delete(id)));
    }
    return imageLoads.get(id);
  }

  function mount(host, bar, mapPage, options) {
    const freeIds = ChickWorldGlobe.presets.map(shape=>shape.id);
    let state = settings();
    let pending = null;
    let warehouseSelection = null;
    let loadingGallery = true;
    let pendingUpload = false;
    let pendingPurchase = null;
    let buying = false;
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
            <button type="button" data-free-button aria-expanded="false" aria-controls="wiWarehouseFree">免费外形 ▾</button>
            <div class="wi-catalog-grid" id="wiWarehouseFree" data-free-choices hidden></div>
            <div class="wi-catalog-grid" data-warehouse></div>
            <p class="wi-empty-warehouse" data-empty></p>
          </section>
        </div>
        <p data-shop-error role="alert" hidden></p>
        ${adminPreview ? '<footer class="wi-catalog-upload"><button type="button" class="wi-store-confirm" data-open-catalog-upload>上传</button><p data-upload-status role="status" hidden></p></footer>' : ''}
      </section>
      ${adminPreview ? `<dialog class="wi-shop-dialog" data-catalog-upload aria-labelledby="wiCatalogUploadTitle">
        <form class="wi-catalog-form">
          <h2 id="wiCatalogUploadTitle">上传世界图形</h2>
          <div class="wi-shop-dialog-actions" role="group" aria-label="上传内容类型">
            <button type="button" data-source="emoji" aria-pressed="true">表情</button>
            <button type="button" data-source="image" aria-pressed="false">图片</button>
          </div>
          <label data-emoji-field>表情<input name="emoji" autocomplete="off" required placeholder="输入或粘贴一个表情"></label>
          <label data-image-field hidden>图片<input name="image" type="file" accept="image/png,image/jpeg,image/webp" disabled required></label>
          <span class="wi-emoji-draft" data-emoji-draft aria-hidden="true" hidden></span>
          <img class="wi-image-draft" data-image-draft alt="待上传的图形预览" hidden>
          <label>图形名称<input name="name" maxlength="64" autocomplete="off" required></label>
          <label>购买价格（🥚）<input name="price" inputmode="numeric" pattern="[0-9]+" autocomplete="off" required></label>
          <p data-catalog-upload-error role="alert" hidden></p>
          <a href="#eggs-admin" data-upload-signin hidden>去站主入口登录</a>
          <div class="wi-shop-dialog-actions">
            <button type="button" class="wi-store-cancel" data-cancel-upload>取消</button>
            <button type="submit" class="wi-store-confirm">发布到公开商店</button>
          </div>
        </form>
      </dialog>` : ''}
      <dialog class="wi-dialog wi-warehouse-delete" data-delete-dialog aria-labelledby="wiDeleteShapeTitle" closedby="none">
        <h3 id="wiDeleteShapeTitle"></h3>
        <p data-delete-error role="alert" hidden></p>
        <footer class="wi-cancel-first">
          <button type="button" data-cancel-delete autofocus>取消</button>
          <button type="button" data-confirm-delete>确定</button>
        </footer>
      </dialog>
      <dialog class="wi-shop-dialog" data-purchase aria-labelledby="wiPurchaseTitle" closedby="none">
        <h2 id="wiPurchaseTitle"></h2>
        <p data-purchase-error role="alert" hidden></p>
        <div class="wi-shop-dialog-actions">
          <button type="button" class="wi-store-cancel" data-cancel-buy autofocus>取消</button>
          <button type="button" class="wi-store-confirm" data-buy>确认</button>
        </div>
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
    const freeButton = find('[data-free-button]');
    const freeChoices = find('[data-free-choices]');
    const replace = find('[data-replace]');
    const purchase = find('[data-purchase]');
    const purchaseError = find('[data-purchase-error]');
    const cancelBuy = find('[data-cancel-buy]');
    const confirmBuy = find('[data-buy]');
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
      return freeIds.includes(id) || (products.has(id) && owns(id)) || photos.has(id);
    }

    function owns(id) {
      if (!adminPreview) return remoteOwned.has(id);
      return id === 'kitty' ? state.owned : state.ownedShapes.includes(id);
    }

    function inWarehouse(id) {
      return owns(id) && (id === 'kitty' ? state.kittyInWarehouse : !state.hiddenShapes.includes(id));
    }

    function warehouseIds() {
      return [...products.keys()].filter(inWarehouse).concat([...photos.keys()]);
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
      item.dataset.shapeId = id;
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
      const stock = [...products];
      find('[data-stock]').replaceChildren(...stock.map(([id,product])=>{
        const owned = owns(id);
        return card(id,owned ? '使用' : product.price+'🥚',
          owned ? '使用 '+product.name : '花费'+product.price+'鸡蛋购买 '+product.name,
          () => owned ? useFromCatalog(id) : offerPurchase(id,product),{purchaseStyle:true});
      }));
      const entries = warehouseIds();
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
        freeChoices.hidden = true;
        freeButton.setAttribute('aria-expanded','false');
        state = settings();
        showCatalog();
        refreshCatalogue();
        find('[data-back]').focus();
      } else {
        warehouseSelection = null;
        house.focus({preventScroll:true});
      }
    }

    function useFromCatalog(id) {
      const world = options.getSelected();
      toggleCatalog(false);
      if (world) pick(id,world.id);
    }

    function offerPurchase(id, product) {
      pendingPurchase = id;
      purchase.querySelector('h2').textContent = `确认花费 ${product.price} 颗鸡蛋购买 ${product.name}？`;
      purchaseError.hidden = true;
      purchase.showModal();
    }

    async function refreshCatalogue() {
      const requests = [loadRemoteCatalog()];
      if (!adminPreview) requests.push(ChickEggWallet.kitty().then(({owned})=>{
        if (owned) remoteOwned.add('kitty');
      }));
      await Promise.allSettled(requests);
      if (!host.isConnected) return;
      const active = options.getWorldShapeIds();
      const ids = catalog.hidden ? active : [...products.keys()];
      await Promise.allSettled(ids.map(loadProductImage));
      if (!host.isConnected) return;
      options.refreshTextures();
      renderBar();
      if (!catalog.hidden) showCatalog();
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
        } else if (products.has(id)) {
          if (!saveSettings({hiddenShapes:[...new Set([...settings().hiddenShapes,id])]}, showDeleteError)) return;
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

    function mountCreateShapes(form, nameField, colorField) {
      const presets = form.querySelector('[data-create-presets]');
      const owned = form.querySelector('[data-create-owned]');
      const gallery = form.querySelector('[data-create-gallery]');
      const preview = form.querySelector('[data-create-preview]');
      const previewName = form.querySelector('[data-create-name]');
      const previewColor = form.querySelector('[data-create-color]');
      let selected = 'chick';

      function redrawPreview() {
        paint(preview,selected,colorField.value);
        previewName.textContent = nameField.value.trim() || '外形预览';
      }

      function refreshSelection() {
        for (const button of form.querySelectorAll('[data-create-shape]')) {
          button.setAttribute('aria-pressed',String(button.dataset.createShape === selected));
        }
        redrawPreview();
      }

      function choice(id) {
        const button = dialogChoice(id,colorField.value,label(id),()=>{
          selected = id;
          refreshSelection();
        });
        button.dataset.createShape = id;
        button.setAttribute('aria-pressed',String(id === selected));
        return button;
      }

      function updateColor() {
        previewColor.value = colorField.value.toUpperCase();
        for (const button of form.querySelectorAll('[data-create-shape]')) {
          const id = button.dataset.createShape;
          if (freeIds.includes(id) || id === 'kitty') paint(button.querySelector('canvas'),id,colorField.value);
        }
        redrawPreview();
      }

      presets.replaceChildren(...freeIds.map(choice));
      nameField.addEventListener('input',()=>{
        previewName.textContent = nameField.value.trim() || '外形预览';
      });
      colorField.addEventListener('input',updateColor);
      colorField.addEventListener('change',updateColor);
      updateColor();

      Promise.all([catalogueReady,galleryReady]).then(async()=>{
        if (!form.isConnected) return;
        state = settings();
        const ids = warehouseIds();
        await Promise.allSettled(ids.map(loadProductImage));
        if (!form.isConnected) return;
        const ready = ids.filter(id=>id === 'kitty' || texture(id));
        gallery.replaceChildren(...ready.map(choice));
        owned.hidden = ready.length === 0;
      });
      return () => selected;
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

    function pngBlob(canvas) {
      return new Promise((resolve,reject)=>
        canvas.toBlob(result=>result ? resolve(result) : reject(new Error('无法创建图片')),'image/png'));
    }

    async function addPhoto(file, worldId) {
      if (!file || worldId === undefined || pendingUpload) return;
      pendingUpload = true;
      message('');
      try {
        const image = await readImage(file);
        const blob = await pngBlob(image.canvas);
        const id = 'photo:'+crypto.randomUUID();
        const name = file.name.replace(/\.[^.]+$/,'').trim().slice(0,64) || '上传图片';
        await writeGallery(store=>store.add({id,name,blob,addedAt:Date.now()}));
        photos.set(id,{...image,name,whitePin:true});
        if (!host.isConnected) return;
        if (catalog.hidden) pick(id,worldId);
        else showCatalog();
      } catch {
        if (host.isConnected) message('无法保存这张图片，请检查存储空间或换用 JPG、PNG、WebP。');
      } finally {
        pendingUpload = false;
      }
    }

    function bindCatalogUpload() {
      const dialog = find('[data-catalog-upload]');
      const form = dialog.querySelector('form');
      const emojiField = form.elements.emoji;
      const imageField = form.elements.image;
      const submit = form.querySelector('[type="submit"]');
      const cancel = find('[data-cancel-upload]');
      const error = find('[data-catalog-upload-error]');
      const signIn = find('[data-upload-signin]');
      const emojiDraft = find('[data-emoji-draft]');
      const imageDraft = find('[data-image-draft]');
      const sourceButtons = [...form.querySelectorAll('[data-source]')];
      let source = 'emoji';
      let draftUrl;
      let pendingPublish;

      function clearImageDraft() {
        if (draftUrl) URL.revokeObjectURL(draftUrl);
        draftUrl = undefined;
        imageDraft.removeAttribute('src');
        imageDraft.hidden = true;
      }

      function selectSource(value) {
        source = value;
        const isEmoji = source === 'emoji';
        find('[data-emoji-field]').hidden = emojiField.disabled = !isEmoji;
        find('[data-image-field]').hidden = imageField.disabled = isEmoji;
        emojiDraft.hidden = !isEmoji || !emojiDraft.textContent;
        imageDraft.hidden = isEmoji || !draftUrl;
        for (const button of sourceButtons) button.setAttribute('aria-pressed',String(button.dataset.source === source));
        error.hidden = true;
      }

      for (const button of sourceButtons) button.onclick = () => selectSource(button.dataset.source);
      emojiField.oninput = () => {
        emojiDraft.textContent = emojiField.value.trim();
        emojiDraft.hidden = !emojiDraft.textContent;
      };
      imageField.onchange = () => {
        clearImageDraft();
        const file = imageField.files[0];
        if (!/^image\/(png|jpeg|webp)$/.test(file?.type || '')) return;
        draftUrl = URL.createObjectURL(file);
        imageDraft.src = draftUrl;
        imageDraft.hidden = false;
      };
      find('[data-open-catalog-upload]').onclick = () => {
        form.reset();
        emojiDraft.textContent = '';
        signIn.hidden = true;
        selectSource('emoji');
        dialog.showModal();
      };
      cancel.onclick = () => dialog.close();
      signIn.onclick = () => dialog.close();
      dialog.addEventListener('close',clearImageDraft);
      dialog.addEventListener('cancel',event=>{
        if (submit.disabled) event.preventDefault();
      });
      form.onsubmit = async event => {
        event.preventDefault();
        if (submit.disabled) return;
        const name = form.elements.name.value.trim();
        const price = form.elements.price.value.trim();
        const emoji = source === 'emoji' ? emojiField.value.trim() : '';
        const file = source === 'image' ? imageField.files[0] : null;
        const validArt = source === 'emoji'
          ? [...new Intl.Segmenter().segment(emoji)].length === 1 && /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20e3/u.test(emoji)
          : /^image\/(png|jpeg|webp)$/.test(file?.type || '');
        if (!name || !/^[0-9]+$/.test(price) || !validArt) {
          error.textContent = '请选择一个表情或图片，填写名称和整数价格。';
          error.hidden = false;
          return;
        }
        error.hidden = true;
        signIn.hidden = true;
        cancel.disabled = submit.disabled = true;
        try {
          const product = {name,price:price.replace(/^0+(?=\d)/,''),emoji:emoji || null,remote:true};
          const image = file ? await readImage(file) : null;
          const png = image?.canvas.toDataURL('image/png').split(',')[1] || null;
          const details = JSON.stringify([name,product.price,product.emoji,png]);
          if (pendingPublish?.details !== details) pendingPublish = {id:'shop:'+crypto.randomUUID(),details};
          const id = pendingPublish.id;
          const status = await ChickEggWallet.publishWorldShape({id,...product,png});
          if (status === 'login') {
            error.textContent = '请用站主账号登录后发布。';
            error.hidden = signIn.hidden = false;
            return;
          }
          if (status !== 'ok') throw new Error('The shape was not published');
          if (image) Object.assign(product,image,{whitePin:hasMultipleColors(image.pixels)});
          products.set(id,product);
          pendingPublish = undefined;
          if (!host.isConnected) return;
          dialog.close();
          showCatalog();
          const notice = find('[data-upload-status]');
          notice.textContent = '已发布到公开商店：'+name;
          notice.hidden = false;
        } catch {
          error.textContent = '暂时无法发布图形，请用相同的图形和价格重试。';
          error.hidden = false;
        } finally {
          cancel.disabled = submit.disabled = false;
        }
      };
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
    cancelBuy.onclick = () => { pendingPurchase = null; purchase.close(); };
    purchase.addEventListener('cancel',event=>event.preventDefault());
    confirmBuy.onclick = async () => {
      const id = pendingPurchase;
      if (!purchase.open || !id || buying) return;
      buying = cancelBuy.disabled = confirmBuy.disabled = true;
      purchaseError.hidden = true;
      try {
        if (adminPreview) {
          const changes = id === 'kitty' ? {owned:true} : {ownedShapes:[...new Set([...settings().ownedShapes,id])]};
          if (!saveSettings(changes,text=>{
            purchaseError.textContent = text;
            purchaseError.hidden = false;
          })) return;
        } else {
          const result = id === 'kitty' ? await ChickEggWallet.kitty(true)
            : await ChickEggWallet.buyWorldShape(id,products.get(id).price === '0');
          if (!result.owned) {
            purchaseError.textContent = result.status === 'insufficient' ? '鸡蛋不足。' : '暂时无法购买此图形。';
            purchaseError.hidden = false;
            return;
          }
          remoteOwned.add(id);
        }
        pendingPurchase = null;
        purchase.close();
        if (!host.isConnected) return;
        showCatalog();
        [...find('[data-stock]').children].find(card=>card.dataset.shapeId === id)?.querySelector('button').focus();
      } catch {
        purchaseError.textContent = '暂时无法完成购买，请重试。';
        purchaseError.hidden = false;
      } finally {
        buying = cancelBuy.disabled = confirmBuy.disabled = false;
      }
    };
    freeButton.onclick = () => {
      const open = freeChoices.hidden;
      freeChoices.hidden = !open;
      freeButton.setAttribute('aria-expanded',String(open));
      if (open) {
        const color = options.getSelected()?.color;
        freeChoices.replaceChildren(...freeIds.map(id=>dialogChoice(id,color,'使用 '+label(id),()=>useFromCatalog(id))));
      }
    };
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

    if (adminPreview) bindCatalogUpload();

    renderBar();
    const catalogueReady = refreshCatalogue();
    const galleryReady = loadGallery().catch(()=>{}).finally(()=>{
      loadingGallery = false;
      if (!host.isConnected) return;
      options.refreshTextures();
      renderBar();
      if (!catalog.hidden) showCatalog();
    });
    return {renderBar,mountCreateShapes};
  }
  return {
    mount,
    getTexture:id=>texture(id)?.pixels,
    getStableArtwork(id) {
      const art = texture(id);
      if (art && !Object.hasOwn(art,'bounds')) art.bounds = ChickWorldGlobe.artworkBounds(art.pixels);
      return art;
    },
    whitePin:id=>texture(id)?.whitePin === true
  };
})();
