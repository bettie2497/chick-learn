/* Rotatable world map for the existing Chick Learn world routes. */
'use strict';

const ChickWorldGlobe = (() => {
  const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
  const dot = (a, b) => a[0]*b[0] + a[1]*b[1] + a[2]*b[2];
  const cross = (a, b) => [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]];
  const unit = v => {
    const length = Math.hypot(...v);
    return v.map(n => n / length);
  };
  const neutral = [0, 0, 0, 1];
  const worldNorth = [0, 1, 0];
  const forward = [0, 0, 1];

  const firstPositions = [
    [-.44, .25, .86], [.43, .37, .82], [.13, -.47, .88],
    [-.43, -.30, -.85], [.47, .24, -.85], [-.20, .71, -.67]
  ].map(unit);

  // Keep positions from earlier visits. Old flat-map records have no globe position.
  function ensurePositions(worlds) {
    const assigned = [];
    for (const world of worlds) {
      const previous = world.globePosition;
      if (!Array.isArray(previous) || previous.length !== 3 ||
          !previous.every(Number.isFinite) || Math.abs(Math.hypot(...previous)-1) > .00001 ||
          assigned.some(position => dot(position,previous) > .999)) {
        delete world.globePosition;
        continue;
      }
      assigned.push(previous);
    }
    for (const [i, world] of worlds.entries()) {
      if (world.globePosition) continue;
      const preferred = firstPositions[i];
      world.globePosition = preferred && assigned.every(position => dot(position,preferred) < .78)
        ? preferred : anchorForNewWorld(assigned);
      assigned.push(world.globePosition);
    }
  }

  function quaternion(axis, angle) {
    const sine = Math.sin(angle / 2);
    return [...axis.map(part => part * sine), Math.cos(angle / 2)];
  }

  function compose(a, b) {
    const [ax, ay, az, aw] = a;
    const [bx, by, bz, bw] = b;
    return unit([
      aw*bx + ax*bw + ay*bz - az*by,
      aw*by - ax*bz + ay*bw + az*bx,
      aw*bz + ax*by - ay*bx + az*bw,
      aw*bw - ax*bx - ay*by - az*bz
    ]);
  }

  function anchorForNewWorld(positions) {
    const goldenAngle = Math.PI * (3 - Math.sqrt(5));
    const samples = Math.max(640, positions.length * 16);
    let best, bestScore = Infinity;
    for (let i = 0; i < samples; i++) {
      const y = 1 - 2 * (i + .5) / samples;
      const r = Math.sqrt(1 - y*y);
      const angle = i * goldenAngle;
      const p = [r*Math.cos(angle), y, r*Math.sin(angle)];
      let score = -1;
      for (const position of positions) score = Math.max(score, dot(p, position));
      if (score < bestScore) {
        bestScore = score;
        best = p;
      }
    }
    return best;
  }

  function outline() {
    const curves = [
      [88,87,116,51,156,40], [166,6,205,8,208,33], [230,23,248,42,236,55],
      [278,79,280,112,277,139], [328,119,353,162,319,186], [335,216,308,237,286,231],
      [278,266,251,290,232,299], [268,317,240,341,221,328], [199,348,185,323,185,310],
      [173,310,161,310,149,310], [139,347,112,344,111,328], [79,338,71,310,105,299],
      [67,277,53,251,51,231], [17,231,8,201,25,181], [-3,147,46,117,93,136]
    ];
    const points = [];
    let x = 93, y = 136;
    for (const [x1,y1,x2,y2,x3,y3] of curves) {
      for (let i = 0; i < 8; i++) {
        const t = i / 8, s = 1 - t;
        points.push([
          (s*s*s*x + 3*s*s*t*x1 + 3*s*t*t*x2 + t*t*t*x3 - 171) / 172,
          (174 - (s*s*s*y + 3*s*s*t*y1 + 3*s*t*t*y2 + t*t*t*y3)) / 172
        ]);
      }
      x = x3;
      y = y3;
    }
    const extent = Math.max(...points.map(p => Math.hypot(...p)));
    return points.map(p => p.map(v => v / extent));
  }
  const chick = outline();

  function eggOutline() {
    return Array.from({length:144}, (_,i) => {
      const a = 2*Math.PI*i/144, h = Math.cos(a);
      return [.73*Math.sin(a)*(1-.205*h), .99*h];
    });
  }
  const flecks = [
    [-.335,.38,.044],[-.38,.29,.021],[.39,.25,.03],[.455,.185,.022],
    [-.47,-.245,.033],[-.365,-.33,.047],[-.49,-.386,.017],
    [.41,-.37,.042],[.32,-.43,.018],[.09,-.72,.029],[-.035,-.67,.017]
  ];

  function sampleCurves(start, segments) {
    const points = [start];
    let from = start;
    for (const [a,b,end] of segments) {
      for (let step=1; step<=10; step++) {
        const t=step/10, s=1-t;
        points.push(from.map((v,i)=>s*s*s*v + 3*s*s*t*a[i] + 3*s*t*t*b[i] + t*t*t*end[i]));
      }
      from = end;
    }
    return points;
  }

  function silhouette(start, outlineSegments, accents) {
    const outline = sampleCurves(start,outlineSegments);
    outline.pop(); // The last curve closes the coast.
    const scale = .98 / Math.max(...outline.map(point=>Math.hypot(...point)));
    const resize = points => points.map(point=>point.map(value=>value*scale));
    return {
      coast: resize(outline),
      accents: accents.map(([kind,origin,segments])=>({kind,points:resize(sampleCurves(origin,segments))}))
    };
  }

  function kittyOutline() {
    const toMap = ([x,y])=>[x-239,157-y];
    // Trace the supplied head, bow and whisker tips as one filled coast.
    const edge = [
      [[249,24],[264,15],[282,22]],
      [[294,25],[305,33],[312,40]],
      [[328,34],[347,25],[361,24]],
      [[379,21],[388,42],[390,77]],
      [[409,86],[405,110],[393,131]],
      [[398,143],[401,157],[402,172]],
      [[414,171],[424,170],[431,172]],
      [[438,173],[438,181],[431,181]],
      [[422,181],[411,180],[403,183]],
      [[403,191],[403,199],[401,207]],
      [[409,207],[421,209],[424,213]],
      [[427,218],[422,220],[417,219]],
      [[410,217],[403,217],[399,216]],
      [[397,226],[394,235],[390,243]],
      [[398,247],[404,250],[409,253]],
      [[416,257],[413,263],[406,260]],
      [[399,257],[391,254],[385,251]],
      [[358,287],[299,295],[235,295]],
      [[186,294],[136,289],[108,259]],
      [[98,265],[86,271],[81,275]],
      [[76,279],[70,273],[75,269]],
      [[84,262],[93,257],[101,253]],
      [[94,245],[89,237],[85,228]],
      [[79,230],[71,232],[66,235]],
      [[61,237],[58,232],[63,228]],
      [[69,225],[77,222],[82,221]],
      [[79,213],[77,205],[76,197]],
      [[68,196],[58,197],[49,198]],
      [[43,200],[41,193],[47,191]],
      [[57,187],[68,187],[76,187]],
      [[75,163],[80,140],[94,116]],
      [[86,101],[88,76],[95,57]],
      [[102,38],[113,28],[130,31]],
      [[148,34],[169,43],[182,52]],
      [[198,48],[218,46],[235,46]]
    ];
    return silhouette(toMap([235,46]),edge.map(curve=>curve.map(toMap)),[]);
  }

  const shapes = {
    chick:{label:'小鸡',coast:chick},
    egg:{label:'蛋',coast:eggOutline(),spots:flecks},
    drumstick:{label:'鸡腿',...silhouette([.04,.56],[
      [[.21,.80],[.53,.85],[.72,.67]], [[.91,.49],[.91,.18],[.75,-.02]],
      [[.56,-.23],[.31,-.27],[.09,-.23]], [[-.13,-.19],[-.29,-.36],[-.44,-.56]],
      [[-.44,-.70],[-.57,-.79],[-.68,-.73]], [[-.77,-.69],[-.78,-.61],[-.75,-.55]],
      [[-.86,-.58],[-.91,-.49],[-.88,-.40]], [[-.85,-.31],[-.75,-.29],[-.65,-.32]],
      [[-.44,-.15],[-.26,-.02],[-.25,.14]], [[-.23,.32],[-.10,.44],[.04,.56]]
    ],[
      ['sand',[-.57,-.24],[
        [[-.45,-.28],[-.40,-.32],[-.39,-.49]], [[-.48,-.65],[-.53,-.84],[-.75,-.78]],
        [[-.98,-.71],[-.99,-.53],[-.89,-.33]], [[-.80,-.23],[-.70,-.20],[-.57,-.24]]
      ]],
      ['light',[.12,.50],[[[.26,.63],[.49,.69],[.63,.55]]]],
      ['shade',[.54,.09],[[[.48,-.01],[.33,-.07],[.20,-.07]]]]
    ])},
    wing:{label:'鸡翅',...silhouette([-.86,.01],[
      [[-.91,.24],[-.62,.47],[-.40,.55]], [[-.27,.63],[-.08,.77],[.09,.75]],
      [[.34,.76],[.44,.57],[.58,.38]], [[.71,.23],[.88,-.21],[.87,-.45]],
      [[.87,-.56],[.79,-.61],[.69,-.54]], [[.45,-.41],[.26,-.21],[.15,-.10]],
      [[.04,.01],[-.03,.03],[-.13,-.02]], [[-.35,-.15],[-.77,-.31],[-.86,.01]]
    ],[
      ['light',[-.65,.17],[[[-.50,.31],[-.26,.35],[-.11,.51]]]],
      ['shade',[-.04,.49],[[[.12,.34],[.19,.18],[.17,.07]]]],
      ['shade',[.31,.54],[[[.45,.40],[.57,.14],[.60,.06]]]]
    ])},
    wingtip:{label:'翅尖',...silhouette([-.71,.28],[
      [[-.67,.49],[-.51,.61],[-.38,.48]], [[-.31,.41],[-.21,.35],[-.09,.40]],
      [[.20,.48],[.48,.35],[.70,.53]], [[.84,.65],[.91,.58],[.86,.42]],
      [[.75,-.02],[.53,-.33],[.26,-.53]], [[.03,-.70],[-.23,-.69],[-.45,-.53]],
      [[-.67,-.38],[-.78,-.20],[-.70,-.05]], [[-.65,.05],[-.76,.14],[-.71,.28]]
    ],[
      ['light',[-.44,.19],[[[-.17,.20],[.02,.11],[.18,.03]],[[.37,.00],[.60,.15],[.71,.33]]]],
      ['shade',[-.46,-.07],[[[-.28,-.27],[.05,-.40],[.27,-.30]]]],
      ['shade',[-.43,-.27],[[[-.26,-.45],[-.04,-.49],[.09,-.46]]]]
    ])},
    kitty:{label:'Kitty',...kittyOutline()}
  };
  const presets = Object.freeze(Object.entries(shapes).filter(([id])=>id!=='kitty').map(([id, {label}]) => Object.freeze({id, label})));

  function mapShape(world) {
    const id = world?.mapShape;
    return typeof id === 'string' && Object.hasOwn(shapes, id) ? id : 'chick';
  }

  function drawShapeIcon(canvas, id, tint) {
    const pen = canvas.getContext('2d');
    const points = shapes[id].coast;
    const scale = Math.min(canvas.width, canvas.height) * .44;
    pen.clearRect(0, 0, canvas.width, canvas.height);
    pen.beginPath();
    for (const [index, [x, y]] of points.entries()) {
      const px = canvas.width / 2 + x * scale;
      const py = canvas.height / 2 - y * scale;
      if (index === 0) pen.moveTo(px, py);
      else pen.lineTo(px, py);
    }
    pen.closePath();
    const shade = pen.createLinearGradient(0, 0, canvas.width, canvas.height);
    shade.addColorStop(0, mix(color(tint), [255,253,212], .59));
    shade.addColorStop(.58, mix(color(tint), [255,247,217], .25));
    shade.addColorStop(1, mix(color(tint), [68,107,103], .21));
    pen.fillStyle = shade;
    pen.fill();
    pen.strokeStyle = '#fff6d9';
    pen.lineWidth = Math.max(1, canvas.width * .013);
    pen.stroke();
  }


  function tangentFrame(center) {
    const east = unit(cross(Math.abs(center[1]) < .98 ? worldNorth : forward, center));
    return [east, cross(center, east)];
  }

  function onSurface(center, east, north, x, y) {
    const angle = Math.hypot(x, y);
    const k = angle ? Math.sin(angle) / angle : 1;
    return center.map((n, i) => n * Math.cos(angle) + k * (x*east[i] + y*north[i]));
  }

  const textureSize = 256;

  function artworkBounds(pixels, size = textureSize) {
    let left = size, top = size, right = -1, bottom = -1;
    for (let offset=3; offset<pixels.length; offset+=4) {
      if (pixels[offset] <= 16) continue;
      const index = (offset-3)/4;
      const x = index % size, y = Math.floor(index/size);
      left = Math.min(left,x);
      top = Math.min(top,y);
      right = Math.max(right,x);
      bottom = Math.max(bottom,y);
    }
    return right >= 0 ? {left,top,right:right+1,bottom:bottom+1} : null;
  }

  function textureIndex(x,y,center,east,north,angularRadius,cosineLimit) {
    const squared=x*x+y*y;
    if (squared>=1) return -1;
    const z=Math.sqrt(1-squared);
    const alignment=center[0]*x+center[1]*y+center[2]*z;
    if (alignment<cosineLimit) return -1;
    const angle=Math.acos(Math.min(1,alignment));
    const multiplier=(angle>1e-7 ? angle/Math.sin(angle) : 1)/angularRadius;
    const u=(east[0]*x+east[1]*y+east[2]*z)*multiplier;
    const v=(north[0]*x+north[1]*y+north[2]*z)*multiplier;
    const tx=Math.floor((1+u)*textureSize/2);
    const ty=Math.floor((1-v)*textureSize/2);
    if (tx<0 || ty<0 || tx>=textureSize || ty>=textureSize) return -1;
    return (ty*textureSize+tx)*4;
  }

  function makeOcean() {
    const tile = document.createElement('canvas');
    tile.width = tile.height = 500;
    const pen = tile.getContext('2d');
    const raster = pen.createImageData(tile.width, tile.height);
    const r = tile.width / 2;
    const light = unit([-.58, .72, .72]);
    for (let y = 0; y < tile.height; y++) {
      for (let x = 0; x < tile.width; x++) {
        const px = (x+.5-r)/r, py = (r-y-.5)/r, q = px*px + py*py;
        if (q > 1) continue;
        const z = Math.sqrt(1-q);
        const direct = Math.max(0, dot([px,py,z], light));
        const rim = Math.pow(1-z, 3);
        const shine = Math.pow(Math.max(0, dot([px,py,z], unitHighlight)), 32);
        const grain = ((x*73 ^ y*109) % 11 - 5) / 3.8;
        const i = (y * tile.width + x)*4;
        raster.data[i] = 12 + 45*direct + 28*rim + 20*shine + grain;
        raster.data[i+1] = 72 + 113*direct + 72*rim + 24*shine + grain;
        raster.data[i+2] = 132 + 96*direct + 49*rim + 22*shine + grain;
        raster.data[i+3] = Math.round(255*clamp((1-Math.sqrt(q))*r, 0, 1));
      }
    }
    pen.putImageData(raster, 0, 0);
    return tile;
  }

  const unitHighlight = unit([-.34, .49, .80]);
  let ocean;

  function makeWaves() {
    return Array.from({length: 122}, (_, i) => {
      const y = 1 - 2*(i+.5)/122;
      const r = Math.sqrt(1-y*y), turn = i * Math.PI*(3-Math.sqrt(5));
      const center = [r*Math.cos(turn), y, r*Math.sin(turn)];
      const [east, north] = tangentFrame(center);
      const spread = .075 + (i*37%13)/150;
      const strokes = [];
      for (let k = 0; k < (i%3 === 0 ? 2 : 1); k++) {
        strokes.push(Array.from({length: 15}, (_, j) => {
          const t = j/14;
          const x = (t-.5)*spread*(k ? .74 : 1) + k*.031;
          const wave = Math.sin(t*2*Math.PI+.44)*.012 + k*.035;
          return onSurface(center, east, north, x, wave);
        }));
      }
      return { center, strokes, opacity: .31 + (i*17%12)/24 };
    });
  }
  const waves = makeWaves();

  function mix(hex, target, share) {
    const from = [1,3,5].map(i => parseInt(hex.slice(i,i+2), 16));
    return 'rgb(' + from.map((v, i) => Math.round(v + (target[i]-v)*share)).join(',') + ')';
  }

  function drawPin(pen, x, y, size, hex, active = false, white = false) {
    pen.save();
    pen.translate(x,y);
    pen.scale(size/26, size/26);
    pen.fillStyle = '#19475f48';
    pen.beginPath();
    pen.ellipse(0, 0, 8, 2.9, 0, 0, Math.PI*2);
    pen.fill();
    const outline = 'M0 0 C-4 -9 -13 -15 -13 -25 A13 13 0 1 1 13 -25 C13 -15 4 -9 0 0Z';
    if (white) {
      const pin = new Path2D(outline+'M4.5 -25 A4.5 4.5 0 1 0 -4.5 -25 A4.5 4.5 0 1 0 4.5 -25Z');
      pen.fillStyle = '#ffffff';
      pen.fill(pin,'evenodd');
      pen.restore();
      return;
    }
    const pin = new Path2D(outline);
    const shade = pen.createLinearGradient(-11,-35,11,-8);
    shade.addColorStop(0, mix(hex,[255,255,255],.30));
    shade.addColorStop(.43, hex);
    shade.addColorStop(1, mix(hex,[48,39,59],.33));
    pen.fillStyle = shade;
    pen.fill(pin);
    pen.strokeStyle = active ? '#fff9db' : '#fffbecdf';
    pen.lineWidth = active ? 1.8 : 1.1;
    pen.stroke(pin);
    pen.fillStyle = '#fff9e9';
    pen.beginPath();
    pen.arc(0,-25,4.5,0,Math.PI*2);
    pen.fill();
    pen.fillStyle = '#ffffffbf';
    pen.beginPath();
    pen.ellipse(-5.1,-32.9,3.1,1.25,-.65,0,Math.PI*2);
    pen.fill();
    pen.restore();
  }

  function clipCoast(vertices) {
    const start = vertices.findIndex(point=>point[2]>=0);
    if (start < 0) return [];
    const count = vertices.length;
    const visible = [];
    let exit;
    for (let i=1; i<=count; i++) {
      const a = vertices[(start+i-1)%count];
      const b = vertices[(start+i)%count];
      if ((a[2] >= 0) !== (b[2] >= 0)) {
        const t = a[2] / (a[2]-b[2]);
        const edge = unit([a[0] + (b[0]-a[0])*t, a[1] + (b[1]-a[1])*t, 0]);
        if (a[2] >= 0) {
          exit = edge;
        } else {
          const bearing = Math.atan2(exit[1],exit[0]);
          const arc = Math.atan2(cross(exit,edge)[2],dot(exit,edge));
          const steps = Math.ceil(Math.abs(arc)/.009);
          for(let j=1; j<steps; j++) {
            const theta = bearing + arc*j/steps;
            visible.push([Math.cos(theta),Math.sin(theta),0]);
          }
        }
        visible.push(edge);
      }
      if (b[2] >= 0) visible.push(b);
    }
    return visible;
  }

  function color(value) {
    return typeof value === 'string' && /^#[a-f0-9]{6}$/i.test(value) ? value : '#f65a58';
  }

  function capacity(worlds) {
    return Math.max(1,Math.ceil(worlds.length/20));
  }

  function mount(stage, worlds, options) {
    const canvas = stage.querySelector('canvas');
    const sphereTarget = stage.querySelector('.wi-sphere-target');
    const worldButtons = stage.querySelector('.wi-world-buttons');
    const ctx = canvas.getContext('2d');
    const hitContext = document.createElement('canvas').getContext('2d');
    const textureBuffer = document.createElement('canvas');
    const texturePen = textureBuffer.getContext('2d');
    let selected = options.selected;
    let rotation = options.camera?.rotation || neutral;
    // The zoom is a fraction of the largest globe that fits on screen.
    const minimumZoom = capacity(worlds) === 1 ? 1 : 1/3;
    const clampZoom = value => clamp(value,minimumZoom,1);
    let zoom = clampZoom(options.camera?.zoom ?? 1);
    ocean ||= makeOcean();

    let trackpadPinch = null;
    let width = 0, height = 0, dpr = 1, frame = 0;
    let hits = [];
    let landRadius = 0;
    let islands = [];

    let lastTap = null, gesture = null;
    const pointers = new Map();
    const targets = new Map();
    const presetArtwork = new Map();
    const globeDiameter = () => Math.max(0, Math.min(width-20,height-28,height*.95))*zoom;
    const globeCenterY = () => height*.475;

    function rotate(v) {
      const [x, y, z, w] = rotation;
      const t = cross([x, y, z], v).map(n => n * 2);
      const u = cross([x, y, z], t);
      return v.map((n, i) => n + w*t[i] + u[i]);
    }

    function faceWorld(world) {
      const at = rotate(world.globePosition);
      const axis = cross(at, forward);
      if (Math.hypot(...axis) > 1e-7) rotation = compose(quaternion(unit(axis), Math.acos(clamp(at[2], -1, 1))), rotation);
      else if (at[2] < 0) rotation = compose(quaternion(worldNorth, Math.PI), rotation);
    }

    function updateIslands() {
      let closest = -1;
      for (let i = 0; i < worlds.length; i++) {
        for (let j = 0; j < i; j++) {
          closest = Math.max(closest, dot(worlds[i].globePosition, worlds[j].globePosition));
        }
      }
      landRadius = Math.min(.278, .42 * Math.acos(clamp(closest, -1, 1)));
      islands = worlds.map(islandFor);
    }

    function stablePreset(world) {
      const shape = mapShape(world);
      const tint = color(world.color);
      const key = shape+':'+tint;
      if (!presetArtwork.has(key)) {
        const size = 128;
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = size;
        drawShapeIcon(canvas,shape,tint);
        const pixels = canvas.getContext('2d').getImageData(0,0,size,size).data;
        presetArtwork.set(key,{canvas,pixels,bounds:artworkBounds(pixels,size)});
      }
      return presetArtwork.get(key);
    }

    function islandFor(world) {
      const artwork = options.getStableArtwork?.(world.mapShape) || options.getEmojiArtwork?.(world.mapShape);
      if (artwork?.bounds) return {world,artwork};
      const [east, north] = tangentFrame(world.globePosition);
      const texture = options.getTexture?.(world.mapShape);
      if (texture) return {world,east,north,texture};
      if (options.stablePresets) {
        const preset = stablePreset(world);
        if (preset.bounds) return {world,artwork:preset};
      }
      const project = ([x, y]) => onSurface(world.globePosition, east, north, x * landRadius, y * landRadius);
      const shape = shapes[mapShape(world)];
      const coast = shape.coast.map(project);
      const flecks = (shape.spots || []).map(([x, y, radius]) => Array.from({length: 14}, (_, i) => {
        const angle = i * Math.PI / 7;
        return project([x + radius * Math.cos(angle), y + radius * .89 * Math.sin(angle)]);
      }));
      const accents = (shape.accents || []).map(({kind, points}) => ({kind, points: points.map(project)}));
      return {world, coast, flecks, accents};
    }

    function updateWorld(world) {
      const index = islands.findIndex(island => island.world.id === world.id);
      if (index === -1) return;
      islands[index] = islandFor(world);
      requestDraw();
    }

    function drawScene() {
      frame = 0;
      if (!width || !height) return;
      if (pointers.size === 2) applyPairMotion();
      ctx.clearRect(0,0,width,height);
      const diameter = globeDiameter();
      const radius = diameter/2;
      const cx = width/2, cy = globeCenterY();
      const mask = 'circle('+radius.toFixed(2)+'px at 50% 47.5%)';
      if (sphereTarget.style.clipPath !== mask) sphereTarget.style.clipPath = mask;
      const px = v => cx + v[0]*radius;
      const py = v => cy - v[1]*radius;
      const pathFor = vertices => {
        const p = new Path2D();
        if (!vertices.length) return p;
        p.moveTo(px(vertices[0]),py(vertices[0]));
        for (let i = 1; i < vertices.length; i++) p.lineTo(px(vertices[i]),py(vertices[i]));
        p.closePath();
        return p;
      };

      function drawStableArtwork(island) {
        const {world,view,artwork} = island;
        // Keep the artwork upright and reduce both axes together as the world turns away.
        const span = radius*landRadius*view[2];
        if (span < 1) return null;
        const x = px(view), y = py(view);
        const left = x-span, top = y-span;
        const side = span*2, pixelsPerSide = artwork.canvas.width;
        const pixelScale = side/pixelsPerSide;
        const bounds = artwork.bounds;
        ctx.drawImage(artwork.canvas,left,top,side,side);
        return {
          world,id:world.id,label:null,pin:null,x,y,viewDepth:view[2],span,texture:true,stableArtwork:true,
          bottom:top+bounds.bottom*pixelScale,
          centerX:left+(bounds.left+bounds.right)*pixelScale/2,
          centerY:top+(bounds.top+bounds.bottom)*pixelScale/2,
          contains(at) {
            const u = Math.floor((at.x-left)/pixelScale), v = Math.floor((at.y-top)/pixelScale);
            return u >= bounds.left && u < bounds.right && v >= bounds.top && v < bounds.bottom
              && artwork.pixels[(v*pixelsPerSide+u)*4+3] > 16;
          }
        };
      }

      function drawTexture(island) {
        const {world,view,texture}=island;
        const east=rotate(island.east), north=rotate(island.north);
        const x=px(view), y=py(view);
        const reach=2*radius*Math.sin(landRadius/2)+1;
        const left=Math.max(0,x-reach), top=Math.max(0,y-reach);
        const w=Math.ceil((Math.min(width,x+reach)-left)*dpr);
        const h=Math.ceil((Math.min(height,y+reach)-top)*dpr);
        if (w<1 || h<1) return null;
        if (textureBuffer.width!==w) textureBuffer.width=w;
        if (textureBuffer.height!==h) textureBuffer.height=h;
        const raster=texturePen.createImageData(w,h);
        const limit=Math.cos(landRadius);
        const sample=(screenX,screenY)=>textureIndex((screenX-cx)/radius,(cy-screenY)/radius,view,east,north,landRadius,limit);
        const light=.86+.14*clamp(view[2]-view[0]*.15,0,1);
        let firstRow=h,lastRow=-1,firstColumn=w,lastColumn=-1;
        for (let row=0;row<h;row++) {
          const py=top+(row+.5)/dpr;
          for (let col=0;col<w;col++) {
            const texel=sample(left+(col+.5)/dpr,py);
            if (texel<0 || texture[texel+3]===0) continue;
            const i=(row*w+col)*4;
            raster.data[i]=texture[texel]*light;
            raster.data[i+1]=texture[texel+1]*light;
            raster.data[i+2]=texture[texel+2]*(.23+.77*light);
            raster.data[i+3]=texture[texel+3];
            firstRow=Math.min(firstRow,row);
            lastRow=Math.max(lastRow,row);
            firstColumn=Math.min(firstColumn,col);
            lastColumn=Math.max(lastColumn,col);
          }
        }
        if (lastRow===-1) return null;
        texturePen.putImageData(raster,0,0);
        ctx.drawImage(textureBuffer,left,top,w/dpr,h/dpr);
        return {world,id:world.id,label:null,pin:null,x,y,viewDepth:view[2],span:radius*landRadius,
          texture:true,bottom:top+(lastRow+1)/dpr,
          centerX:left+(firstColumn+lastColumn+1)/(2*dpr),
          centerY:top+(firstRow+lastRow+1)/(2*dpr),
          contains(at) {
            const i=sample(at.x,at.y);
            return i>=0 && texture[i+3]>16;
          }};
      }

      function strokeOnSurface(points) {
        ctx.beginPath();
        for (let i=1; i<points.length; i++) {
          let a = points[i-1], b = points[i];
          if (a[2]<0 && b[2]<0) continue;
          if ((a[2]<0)!==(b[2]<0)) {
            const t = a[2]/(a[2]-b[2]);
            const edge = unit([a[0]+t*(b[0]-a[0]),a[1]+t*(b[1]-a[1]),0]);
            if (a[2]<0) a=edge;
            else b=edge;
          }
          ctx.moveTo(px(a),py(a));
          ctx.lineTo(px(b),py(b));
        }
        ctx.stroke();
      }

      ctx.save();
      ctx.translate(cx, cy+radius*.98+11);
      ctx.scale(1,.21);
      const shadow = ctx.createRadialGradient(4,0,radius*.04,4,0,radius*.89);
      shadow.addColorStop(0,'#2f6e9561');
      shadow.addColorStop(.57,'#35789d30');
      shadow.addColorStop(1,'#35789d00');
      ctx.fillStyle = shadow;
      ctx.fillRect(-radius,-radius,radius*2,radius*2);
      ctx.restore();

      ctx.drawImage(ocean,cx-radius,cy-radius,diameter,diameter);
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx,cy,Math.max(0,radius-.25),0,Math.PI*2);
      ctx.clip();
      const rim = ctx.createLinearGradient(cx-radius,cy-radius,cx+radius,cy+radius);
      rim.addColorStop(0,'#f4ffffc7');
      rim.addColorStop(.52,'#b8f5ff39');
      rim.addColorStop(1,'#93e4f172');
      ctx.strokeStyle = rim;
      ctx.lineWidth = 2.3;
      ctx.stroke();

      ctx.lineCap = 'round';
      for (const wave of waves) {
        const depth = rotate(wave.center)[2];
        if (depth < .034) continue;
        ctx.strokeStyle = 'rgba(246, 253, 255,' + (wave.opacity * clamp(depth*2.1,0,1)) + ')';
        ctx.lineWidth = clamp(radius*.0105,.7,1.85);
        for (const stroke of wave.strokes) {
          const vertices = stroke.map(rotate);
          ctx.beginPath();
          ctx.moveTo(px(vertices[0]),py(vertices[0]));
          for (let i = 1; i < vertices.length; i++) ctx.lineTo(px(vertices[i]),py(vertices[i]));
          ctx.stroke();
        }
      }

      const views = islands.map(island => ({...island, view:rotate(island.world.globePosition)})).sort((a,b)=>a.view[2]-b.view[2]);
      const hiddenDepth = -Math.sin(landRadius);
      hits = [];
      for (const island of views) {
        const {world, view} = island;
        if (view[2] < hiddenDepth) continue;
        if (island.artwork || island.texture) {
          const mark = island.artwork ? drawStableArtwork(island) : drawTexture(island);
          if (mark) hits.push(mark);
          continue;
        }
        const vertices = clipCoast(island.coast.map(rotate));
        if (vertices.length < 3) continue;
        const path = pathFor(vertices);
        const x = px(view), y = py(view);
        const span = radius * landRadius;
        const tint = color(world.color);
        const selectedWorld = world.id === selected;
        ctx.save();
        const relief = clamp(span * .085, 1.4, 5) * clamp(view[2] * 3, 0, 1);
        ctx.translate(0, relief);
        ctx.fillStyle = mix(tint,[72,68,64],.57);
        ctx.fill(path);
        ctx.strokeStyle = '#113d5a5e';
        ctx.lineWidth = clamp(span*.05,1,2.7);
        ctx.stroke(path);
        ctx.restore();

        const turf = ctx.createLinearGradient(x-span*.35,y-span,x+span*.45,y+span);
        turf.addColorStop(0,mix(tint,[255,253,212],.59));
        turf.addColorStop(.58,mix(tint,[255,247,217],.25));
        turf.addColorStop(1,mix(tint,[68,107,103],.21));
        ctx.fillStyle = turf;
        ctx.fill(path);
        if (island.flecks.length || island.accents.length) {
          ctx.save();
          ctx.clip(path);
          for (const [index, fleck] of island.flecks.entries()) {
            ctx.fillStyle = index % 3 === 1 ? '#fff9df8c' : '#732f251f';
            ctx.fill(pathFor(clipCoast(fleck.map(rotate))));
          }
          for (const {kind, points} of island.accents) {
            const projected = points.map(rotate);
            if (kind === 'sand') {
              ctx.fillStyle = mix(tint, [255, 249, 216], .81);
              ctx.fill(pathFor(clipCoast(projected)));
            } else {
              ctx.strokeStyle = kind === 'light' ? '#fff7ddad' : '#27394756';
              ctx.lineWidth = clamp(span * .034, .8, 2.1);
              strokeOnSurface(projected);
            }
          }
          ctx.restore();
        }
        ctx.strokeStyle = selectedWorld ? '#fff3a9' : '#fff6d9e0';
        ctx.lineWidth = selectedWorld ? 2.15 : 1.15;
        ctx.stroke(path);
        const shapeX = vertices.map(px), shapeY = vertices.map(py);
        const top = Math.min(...shapeY), bottom = Math.max(...shapeY);
        hits.push({world, id:world.id, path, label:null, pin:null, x, y, viewDepth:view[2], span,
          bottom:bottom+relief, centerX:(Math.min(...shapeX)+Math.max(...shapeX))/2, centerY:(top+bottom)/2});
      }
      const labels = [];
      for (const mark of hits) {
        if (mark.viewDepth < .23) continue;
        const {world} = mark;
        const compactPin = mark.texture || world.mapShape === 'kitty';
        const minimumPin = compactPin ? 10 : 13;
        const size = clamp(mark.span * (compactPin ? .47 : .68), mark.stableArtwork ? 0 : minimumPin, compactPin ? 23 : 32)
          * (.77 + .23 * mark.viewDepth);
        const tipY = mark.centerY;
        drawPin(ctx,mark.centerX,tipY,size,color(world.color),world.id === selected,options.whitePin?.(world.mapShape));
        mark.pin = [mark.centerX-size*.58,tipY-size*1.51,size*1.16,size*1.6];
        mark.pinCenterY = tipY-size*25/26;
        if (mark.viewDepth > .55) labels.push({mark,world});
      }
      labels.sort((a,b) => Number(b.world.id === selected)-Number(a.world.id === selected) || b.mark.viewDepth-a.mark.viewDepth);
      const placed = [];
      for (const {mark,world} of labels) {
        const isSelected = world.id === selected;
        const fontSize = isSelected ? 12 : 11;
        ctx.font = (isSelected?'700 ':'600 ') + fontSize + 'px system-ui, "PingFang SC", sans-serif';
        let label = world.name;
        while (ctx.measureText(label).width > 68 && label.length > 2) label = label.slice(0,-2) + '…';
        const w = ctx.measureText(label).width+13, h = 19;
        const x = mark.x-w/2;
        const y = !mark.texture && mapShape(world) === 'chick' ? mark.y + mark.span * .62 : mark.bottom + 3;
        if ([x, x + w].some(left => [y, y + h].some(top => Math.hypot(left - cx, top - cy) >= radius))) continue;
        if (placed.some(box=>x < box[0]+box[2]+3 && x+w+3 > box[0] && y < box[1]+box[3]+3 && y+h+3 > box[1])) continue;
        if (hits.some(other => other !== mark && other.pin &&
          x < other.pin[0] + other.pin[2] && x + w > other.pin[0] &&
          y < other.pin[1] + other.pin[3] && y + h > other.pin[1])) continue;
        const rect = [x,y,w,h];
        ctx.fillStyle = isSelected ? '#fff0bc' : '#163e5ce3';
        ctx.beginPath();
        ctx.roundRect(...rect,6);
        ctx.fill();
        ctx.fillStyle = isSelected ? '#614523' : '#f8fdff';
        ctx.textBaseline = 'middle';
        ctx.textAlign = 'center';
        ctx.fillText(label,mark.x,y+h/2+.25);
        placed.push(rect);
        mark.label = rect;
      }
      ctx.restore();
      for (const island of views) {
        const button = targets.get(island.world.id);
        if (!button) continue;
        const mark = hits.find(mark => mark.id === island.world.id);
        button.style.left = (mark?.pin ? mark.centerX : px(island.view)) + 'px';
        button.style.top = (mark?.pin ? mark.centerY : py(island.view)) + 'px';
      }
    }

    function requestDraw() {
      if (!frame) frame = requestAnimationFrame(drawScene);
    }

    function resize() {
      const rect = stage.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      width = rect.width;
      height = rect.height;
      dpr = Math.min(2,window.devicePixelRatio || 1);
      canvas.width = Math.round(width*dpr);
      canvas.height = Math.round(height*dpr);
      ctx.setTransform(dpr,0,0,dpr,0,0);
      requestDraw();
    }

    function addWorldTargets() {
      for (const world of worlds) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'wi-world-target';
        button.setAttribute('aria-label',world.name);
        button.setAttribute('aria-pressed',String(world.id === selected));
        button.addEventListener('focus', () => {
          const [x,y,depth] = rotate(world.globePosition);
          const radius = globeDiameter()/2;
          if (depth < .64 || Math.abs(x)*radius > width/2-30 || Math.abs(y)*radius > height*.45-32) faceWorld(world);
          requestDraw();
        });
        button.addEventListener('click', () => selectWorld(world.id));
        targets.set(world.id,button);
        worldButtons.append(button);
      }
    }

    function selectWorld(id) {
      selected = id;
      for (const [worldId,button] of targets) button.setAttribute('aria-pressed',String(worldId === selected));
      options.onSelect(id);
      requestDraw();
    }

    function localPoint(event) {
      const rect = stage.getBoundingClientRect();
      return {x:event.clientX-rect.left,y:event.clientY-rect.top};
    }

    function insideGlobe(point) {
      return Math.hypot(point.x-width/2,point.y-globeCenterY()) <= globeDiameter()/2;
    }

    function includesPoint(box, at) {
      return box && at.x >= box[0] && at.x <= box[0]+box[2] && at.y >= box[1] && at.y <= box[1]+box[3];
    }

    function hitWorld(at, isTouch) {
      const foremost = [...hits].reverse();
      for (const hit of foremost) if (includesPoint(hit.pin,at) || includesPoint(hit.label,at)) return hit.id;
      for (const hit of foremost) if (hit.contains ? hit.contains(at) : hitContext.isPointInPath(hit.path,at.x,at.y)) return hit.id;
      let nearest = undefined, distance = isTouch ? 22 : 0;
      for (const hit of foremost) {
        if (!hit.pin) continue;
        const d = Math.hypot(hit.centerX-at.x,hit.pinCenterY-at.y);
        if (d < distance) {
          distance = d;
          nearest = hit.id;
        }
      }
      return nearest;
    }

    function rotateBy(dx, dy) {
      if (!dx && !dy) return;
      const sensitivity = Math.PI / Math.max(170, Math.min(width,height)*.63);
      const move = [dy,dx,0];
      rotation = compose(quaternion(unit(move), Math.hypot(dx,dy)*sensitivity),rotation);
    }

    function pairGeometry() {
      const [a,b] = pointers.values();
      return { x:(a.x+b.x)/2, y:(a.y+b.y)/2, distance:Math.max(1,Math.hypot(a.x-b.x,a.y-b.y)) };
    }

    function applyPairMotion() {
      for (const point of pointers.values()) {
        if (!insideGlobe(point)) {
          gesture.pair = null;
          return;
        }
      }
      const pair = gesture.pair;
      const next = pairGeometry();
      if (!pair) {
        gesture.pair = {last:next,distance:next.distance,zoom};
        return;
      }
      rotateBy(next.x-pair.last.x,next.y-pair.last.y);
      zoom = clampZoom(pair.zoom*next.distance/pair.distance);
      pair.last = next;
    }

    sphereTarget.addEventListener('pointerdown', event => {
      if (event.button !== 0 || pointers.size === 2) return;
      const first = pointers.size === 0;
      if (first) trackpadPinch = null;
      if (first && frame) {
        cancelAnimationFrame(frame);
        drawScene();
      }
      const at = localPoint(event);
      if (!insideGlobe(at)) return;
      pointers.set(event.pointerId,at);
      sphereTarget.setPointerCapture(event.pointerId);
      if (first) gesture = {start:at,last:at,id:hitWorld(at,event.pointerType === 'touch'),moved:false};
      else {
        gesture.moved = true;
        const pair = pairGeometry();
        gesture.pair = {last:pair,distance:pair.distance,zoom};
        lastTap = null;
        stage.dataset.dragging = '';
        requestDraw();
      }
    });

    sphereTarget.addEventListener('pointermove', event => {
      if (!pointers.has(event.pointerId)) return;
      const at = localPoint(event);
      const inside = insideGlobe(at);
      pointers.set(event.pointerId,at);
      if (!inside) {
        gesture.moved = true;
        gesture.last = null;
        gesture.pair = null;
        lastTap = null;
        return;
      }
      if (pointers.size === 2) {
        requestDraw();
        return;
      }
      if (!gesture.moved && Math.hypot(at.x-gesture.start.x,at.y-gesture.start.y) > 5) {
        gesture.moved = true;
        stage.dataset.dragging = '';
        lastTap = null;
      }
      if (gesture.moved) {
        if (gesture.last) rotateBy(at.x-gesture.last.x,at.y-gesture.last.y);
        gesture.last = at;
        requestDraw();
      }
    });

    function endPointer(event) {
      if (!pointers.has(event.pointerId)) return;
      if (pointers.size === 2) {
        if (event.type === 'pointerup') pointers.set(event.pointerId,localPoint(event));
        applyPairMotion();
        requestDraw();
      }
      pointers.delete(event.pointerId);
      if (pointers.size) {
        const remaining = pointers.values().next().value;
        gesture.last = insideGlobe(remaining) ? remaining : null;
        return;
      }
      delete stage.dataset.dragging;
      if (event.type === 'pointerup' && !gesture.moved && gesture.id !== undefined && insideGlobe(localPoint(event))) {
        const id = gesture.id;
        const at = localPoint(event);
        const now = performance.now();
        selectWorld(id);
        if (lastTap?.id === id && now-lastTap.time < 430 && Math.hypot(at.x-lastTap.x,at.y-lastTap.y) < 58) {
          lastTap = null;
          options.onOpen(id);
        } else lastTap = {...at,id,time:now};
      } else if (!gesture.moved) lastTap = null;
      gesture = null;
    }
    sphereTarget.addEventListener('pointerup',endPointer);
    sphereTarget.addEventListener('pointercancel',endPointer);
    sphereTarget.addEventListener('lostpointercapture',endPointer);

    function zoomFromTrackpad(value) {
      zoom = clampZoom(value);
      requestDraw();
    }

    sphereTarget.addEventListener('wheel', event => {
      if (!insideGlobe(localPoint(event))) return;
      const mode = event.deltaMode;
      const dx = event.deltaX * (mode === 1 ? 16 : mode === 2 ? width : 1);
      const dy = event.deltaY * (mode === 1 ? 16 : mode === 2 ? height : 1);
      if (!dx && !dy) return;
      event.preventDefault();
      if (pointers.size || trackpadPinch !== null) return;
      if (event.ctrlKey) {
        lastTap = null;
        zoomFromTrackpad(zoom*Math.exp(-clamp(dy,-150,150)*.01));
        return;
      }
      lastTap = null;
      rotateBy(-clamp(dx,-170,170),-clamp(dy,-170,170));
      requestDraw();
    }, {passive:false});

    function webKitPinchInside(event) {
      // When WebKit doesn't expose a position, the clipped target scopes the gesture.
      return !Number.isFinite(event.clientX) || !Number.isFinite(event.clientY) || insideGlobe(localPoint(event));
    }

    sphereTarget.addEventListener('gesturestart', event => {
      if (pointers.size || !webKitPinchInside(event)) return;
      event.preventDefault();
      lastTap = null;
      trackpadPinch = zoom;
    }, {passive:false});
    sphereTarget.addEventListener('gesturechange', event => {
      if (trackpadPinch === null || !webKitPinchInside(event)) return;
      event.preventDefault();
      if (Number.isFinite(event.scale) && event.scale > 0) zoomFromTrackpad(trackpadPinch*event.scale);
    }, {passive:false});
    sphereTarget.addEventListener('gestureend', event => {
      if (trackpadPinch === null) return;
      event.preventDefault();
      trackpadPinch = null;
    }, {passive:false});

    stage.addEventListener('keydown', event => {
      const steps = {ArrowLeft:[-24,0],ArrowRight:[24,0],ArrowUp:[0,-24],ArrowDown:[0,24]};
      if (!steps[event.key]) return;
      event.preventDefault();
      rotateBy(...steps[event.key]);
      requestDraw();
    });

    if (options.revealSelected) {
      const world = worlds.find(item => item.id === selected);
      if (world && rotate(world.globePosition)[2] < .57) faceWorld(world);
    }
    updateIslands();
    addWorldTargets();
    const observer = new ResizeObserver(resize);
    observer.observe(stage);
    resize();

    return {
      updateWorld,
      destroy() {
        observer.disconnect();
        if (frame) cancelAnimationFrame(frame);
        return {rotation,zoom};
      }
    };
  }

  return {mount, ensurePositions, capacity, color, presets, mapShape, drawShapeIcon, textureSize, artworkBounds};
})();
