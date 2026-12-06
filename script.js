(function () {
  "use strict";

  var canvas = document.getElementById("canvas");
  var ctx = canvas.getContext("2d");

  var hudTime = document.getElementById("hud-time");
  var hudSpeed = document.getElementById("hud-speed");
  var hudFuel = document.getElementById("hud-fuel");
  var hudTarget = document.getElementById("hud-target");

  var engineContainer = document.getElementById("engine-container");
  var engineBtns = engineContainer.querySelectorAll(".engine-btn");
  var fuelSlider = document.getElementById("fuel-slider");
  var fuelValue = document.getElementById("fuel-value");

  var startBtn = document.getElementById("start-btn");
  var burnBtn = document.getElementById("burn-btn");
  var resetBtn = document.getElementById("reset-btn");
  var restartBtn = document.getElementById("restart-btn");
  var landBtn = document.getElementById("land-btn");
  
  var rcsLeftBtn = document.getElementById("rcs-left");
  var rcsRightBtn = document.getElementById("rcs-right");
  var rcsUpBtn = document.getElementById("rcs-up");
  var rcsDownBtn = document.getElementById("rcs-down");
  var rcsBrakeBtn = document.getElementById("rcs-brake"); // Вернули тормоз

  var messageBox = document.getElementById("message");
  var messageTitle = document.getElementById("message-title");
  var messageText = document.getElementById("message-text");

  var WORLD = {
    earth: { x: -220, y: -40, z: -60, r: 70 },
    moon:  { x:  260, y:  70, z:  40, r: 45 }
  };

  var G_EARTH = 4200;
  var G_MOON = 620;
  var START_ORBIT_OFFSET = 90;
  var START_SPEED = 55;
  var MAX_TIME = 300;
  var LANDING_SPEED_LIMIT = 15;
  var LANDING_DISTANCE_LIMIT = 60;

  var ENGINES = [{ force: 10 }, { force: 25 }, { force: 50 }];
  var currentEngine = 1;

  var camera = { 
    yaw: 0.6, 
    pitch: 0.25, 
    distance: 150, 
    target: { x: 0, y: 0, z: 0 }, 
    fov: 60 
  };
  
  var isDragging = false;
  var lastMouseX = 0, lastMouseY = 0;

  var state = null;
  var running = false;
  var lastTimestamp = 0;
  var accumulatedTime = 0;
  var STEP = 1 / 120;
  
  var engineThrusting = false;
  var rcsLeft = false, rcsRight = false, rcsUp = false, rcsDown = false, rcsBrake = false;
  var keys = { left: false, right: false, up: false, down: false, brake: false };

  function fitCanvas() {
    var wrap = canvas.parentElement;
    var dpr = window.devicePixelRatio || 1;
    var w = wrap.clientWidth, h = wrap.clientHeight;
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    canvas.style.width = w + "px"; canvas.style.height = h + "px";
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  window.addEventListener("resize", function () { fitCanvas(); render(); });

  // Камера (мышь)
  canvas.addEventListener("mousedown", function(e) { isDragging = true; lastMouseX = e.clientX; lastMouseY = e.clientY; });
  window.addEventListener("mousemove", function(e) {
    if (!isDragging) return;
    var dx = e.clientX - lastMouseX, dy = e.clientY - lastMouseY;
    camera.yaw -= dx * 0.005;
    camera.pitch -= dy * 0.005;
    camera.pitch = Math.max(-Math.PI/2 + 0.1, Math.min(Math.PI/2 - 0.1, camera.pitch));
    lastMouseX = e.clientX; lastMouseY = e.clientY;
  });
  window.addEventListener("mouseup", function() { isDragging = false; });
  
  // Камера (тач)
  canvas.addEventListener("touchstart", function(e) {
    if (e.touches.length === 1) { isDragging = true; lastMouseX = e.touches[0].clientX; lastMouseY = e.touches[0].clientY; }
  });
  window.addEventListener("touchmove", function(e) {
    if (!isDragging || e.touches.length !== 1) return;
    var dx = e.touches[0].clientX - lastMouseX, dy = e.touches[0].clientY - lastMouseY;
    camera.yaw -= dx * 0.005; camera.pitch -= dy * 0.005;
    camera.pitch = Math.max(-Math.PI/2 + 0.1, Math.min(Math.PI/2 - 0.1, camera.pitch));
    lastMouseX = e.touches[0].clientX; lastMouseY = e.touches[0].clientY;
  });
  window.addEventListener("touchend", function() { isDragging = false; });

  function project(p) {
    var dx = p.x - camera.target.x, dy = p.y - camera.target.y, dz = p.z - camera.target.z;
    var cosY = Math.cos(-camera.yaw), sinY = Math.sin(-camera.yaw);
    var rx = dx * cosY - dz * sinY, rz = dx * sinY + dz * cosY, ry = dy;
    var cosP = Math.cos(-camera.pitch), sinP = Math.sin(-camera.pitch);
    var ry2 = ry * cosP - rz * sinP, rz2 = ry * sinP + rz * cosP;
    var camZ = rz2 + camera.distance;
    if (camZ <= 1) return null;

    var w = canvas.clientWidth, h = canvas.clientHeight;
    var f = (h / 2) / Math.tan((camera.fov * Math.PI / 180) / 2);
    var sx = w / 2 + (rx * f) / camZ, sy = h / 2 - (ry2 * f) / camZ;
    return { x: sx, y: sy, depth: camZ, scale: f / camZ };
  }

  function v3(x, y, z) { return { x: x, y: y, z: z }; }
  function length(v) { return Math.sqrt(v.x * v.x + v.y * v.y + v.z * v.z); }
  function dist(a, b) { return Math.sqrt((a.x-b.x)**2 + (a.y-b.y)**2 + (a.z-b.z)**2); }

  function randomLandingZones(count) {
    var zones = [];
    for (var i = 0; i < count; i++) {
      var lat = (Math.random() - 0.5) * Math.PI * 0.8; 
      var lon = Math.random() * Math.PI * 2;
      var dy = Math.sin(lat), dx = Math.cos(lat) * Math.cos(lon), dz = Math.cos(lat) * Math.sin(lon);
      zones.push({ dir: v3(dx, dy, dz), width: 0.25 + Math.random() * 0.2, id: i + 1 });
    }
    return zones;
  }

  function checkLandedInZone(point, moon, zone) {
    var dx = point.x - moon.x, dy = point.y - moon.y, dz = point.z - moon.z;
    var len = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (len === 0) return false;
    dx /= len; dy /= len; dz /= len;
    var dot = dx * zone.dir.x + dy * zone.dir.y + dz * zone.dir.z;
    var angle = Math.acos(Math.max(-1, Math.min(1, dot)));
    return angle <= zone.width;
  }

  function resetState() {
    var e = WORLD.earth, m = WORLD.moon;
    var dirToMoon = v3(m.x - e.x, m.y - e.y, m.z - e.z);
    var len = length(dirToMoon);
    dirToMoon.x /= len; dirToMoon.y /= len; dirToMoon.z /= len;

    var startR = e.r + START_ORBIT_OFFSET;
    var sx = e.x + dirToMoon.x * startR, sy = e.y + dirToMoon.y * startR, sz = e.z + dirToMoon.z * startR;

    var up = v3(0, 1, 0);
    var tangent = v3(
      dirToMoon.y * up.z - dirToMoon.z * up.y,
      dirToMoon.z * up.x - dirToMoon.x * up.z,
      dirToMoon.x * up.y - dirToMoon.y * up.x
    );
    var tlen = length(tangent) || 1;
    tangent.x /= tlen; tangent.y /= tlen; tangent.z /= tlen;

    var startFuel = parseFloat(fuelSlider.value);

    state = {
      ship: { 
        x: sx, y: sy, z: sz, 
        vx: tangent.x * START_SPEED, vy: tangent.y * START_SPEED, vz: tangent.z * START_SPEED 
      },
      time: 0, fuel: startFuel,
      trail: [v3(sx, sy, sz)], status: "idle",
      zones: randomLandingZones(2),
      yaw: 90, // Горизонтальный поворот
      pitch: 0 // Наклон вверх/вниз
    };

    running = false; accumulatedTime = 0; lastTimestamp = 0;
    engineThrusting = false; rcsLeft = false; rcsRight = false; rcsUp = false; rcsDown = false; rcsBrake = false;
    
    camera.target = { x: sx, y: sy, z: sz };
    camera.yaw = 0.6; camera.pitch = 0.25; camera.distance = 150;

    hudTarget.textContent = "1–2";
    updateHud(); hideMessage(); updateButtons();
  }

  function shipSpeed() {
    var s = state.ship;
    return Math.sqrt(s.vx * s.vx + s.vy * s.vy + s.vz * s.vz);
  }

  function updateHud() {
    if (!state) return;
    hudTime.textContent = state.time.toFixed(1) + " с";
    hudSpeed.textContent = shipSpeed().toFixed(1);
    hudFuel.textContent = Math.max(0, state.fuel).toFixed(1);
    
    if (state.status === "flying") {
      var inZone = false;
      for (var i = 0; i < state.zones.length; i++) {
        if (checkLandedInZone(state.ship, WORLD.moon, state.zones[i])) { inZone = true; break; }
      }
      var distanceToMoon = dist(state.ship, WORLD.moon) - WORLD.moon.r;
      var speed = shipSpeed();
      
      if (inZone && speed < LANDING_SPEED_LIMIT && distanceToMoon < LANDING_DISTANCE_LIMIT) {
        landBtn.disabled = false;
        landBtn.style.background = "#4ea1ff";
        landBtn.style.color = "#06101f";
        landBtn.textContent = "ПРИЗЕМЛИТЬСЯ!";
      } else {
        landBtn.disabled = true;
        landBtn.style.background = "#2a3350";
        landBtn.style.color = "#6c7796";
        landBtn.textContent = "Приземление";
      }
    } else {
      landBtn.disabled = true;
      landBtn.style.background = "#2a3350";
      landBtn.style.color = "#6c7796";
      landBtn.textContent = "Приземление";
    }
  }

  function updateButtons() {
    var flying = state && state.status === "flying";
    var finished = state && (state.status === "won" || state.status === "lost");
    startBtn.disabled = flying || finished;
    resetBtn.disabled = false;
    burnBtn.disabled = !flying || state.fuel <= 0;
    rcsLeftBtn.disabled = !flying || state.fuel <= 0;
    rcsRightBtn.disabled = !flying || state.fuel <= 0;
    rcsUpBtn.disabled = !flying || state.fuel <= 0;
    rcsDownBtn.disabled = !flying || state.fuel <= 0;
    rcsBrakeBtn.disabled = !flying || state.fuel <= 0;
    fuelSlider.disabled = flying || finished;
    engineBtns.forEach(b => b.disabled = flying || finished);
  }

  function showMessage(title, text) {
    messageTitle.textContent = title; messageText.textContent = text;
    messageBox.classList.remove("hidden");
  }
  function hideMessage() { messageBox.classList.add("hidden"); }

  function accelAt(p) {
    var e = WORLD.earth, m = WORLD.moon;
    var dxE = e.x - p.x, dyE = e.y - p.y, dzE = e.z - p.z;
    var dE2 = dxE*dxE + dyE*dyE + dzE*dzE;
    var dE = Math.sqrt(dE2) || 1;
    var aE = G_EARTH / dE2;
    var axE = aE * (dxE/dE), ayE = aE * (dyE/dE), azE = aE * (dzE/dE);

    var dxM = m.x - p.x, dyM = m.y - p.y, dzM = m.z - p.z;
    var dM2 = dxM*dxM + dyM*dyM + dzM*dzM;
    var dM = Math.sqrt(dM2) || 1;
    var aM = G_MOON / dM2;
    var axM = aM * (dxM/dM), ayM = aM * (dyM/dM), azM = aM * (dzM/dM);

    return { ax: axE + axM, ay: ayE + ayM, az: azE + azM };
  }

  function stepPhysics(dt) {
    var s = state.ship;
    var a = accelAt(s);

    // Камера следует за кораблём
    camera.target.x += (s.x - camera.target.x) * 15 * dt;
    camera.target.y += (s.y - camera.target.y) * 15 * dt;
    camera.target.z += (s.z - camera.target.z) * 15 * dt;

    // Вращение (Рыскание и Тангаж)
    if (state.fuel > 0) {
      var rotSpeed = 45; // градусов в секунду
      if (rcsLeft || keys.left) { state.yaw -= rotSpeed * dt; state.fuel -= 2 * dt; }
      if (rcsRight || keys.right) { state.yaw += rotSpeed * dt; state.fuel -= 2 * dt; }
      if (rcsUp || keys.up) { state.pitch += rotSpeed * dt; state.fuel -= 2 * dt; }
      if (rcsDown || keys.down) { state.pitch -= rotSpeed * dt; state.fuel -= 2 * dt; }
      
      state.pitch = Math.max(-80, Math.min(80, state.pitch));
    }

    // Тормоз (гасим скорость)
    if (rcsBrake || keys.brake) {
      var spd = shipSpeed();
      if (spd > 0.1) {
        var brakeFactor = Math.max(0, 1 - 2.5 * dt);
        s.vx *= brakeFactor;
        s.vy *= brakeFactor;
        s.vz *= brakeFactor;
        state.fuel -= 10 * dt;
      }
    }

    // Тяга
    var radYaw = state.yaw * Math.PI / 180;
    var radPitch = state.pitch * Math.PI / 180;
    
    var force = 0;
    if (engineThrusting && state.fuel > 0) {
      force = ENGINES[currentEngine].force;
      state.fuel -= force * dt * 0.5;
      if (state.fuel < 0) state.fuel = 0;
    }

    var thrustX = Math.cos(radPitch) * Math.cos(radYaw) * force;
    var thrustY = Math.sin(radPitch) * force;
    var thrustZ = Math.cos(radPitch) * Math.sin(radYaw) * force;

    s.vx += (a.ax + thrustX) * dt;
    s.vy += (a.ay + thrustY) * dt;
    s.vz += (a.az + thrustZ) * dt;
    
    s.x += s.vx * dt; s.y += s.vy * dt; s.z += s.vz * dt;
    state.time += dt;

    var trail = state.trail, last = trail[trail.length - 1];
    if (dist(s, last) > 4) {
      trail.push(v3(s.x, s.y, s.z));
      if (trail.length > 2500) trail.shift();
    }
    
    checkEndConditions();
    updateHud();
  }

  function checkEndConditions() {
    var s = state.ship;

    if (dist(s, WORLD.earth) <= WORLD.earth.r) {
      endGame("lost", "Аппарат упал на Землю", "Вы слишком близко подошли к Земле."); return;
    }

    if (dist(s, WORLD.moon) <= WORLD.moon.r) {
      var speed = shipSpeed();
      if (speed > LANDING_SPEED_LIMIT) {
        endGame("lost", "Крушение!", "Скорость слишком высока: " + speed.toFixed(1) + ". Максимум: " + LANDING_SPEED_LIMIT);
        return;
      }
    }

    if (Math.sqrt(s.x*s.x + s.y*s.y + s.z*s.z) > 2500) {
      endGame("lost", "Аппарат улетел в космос", "Потерян в открытом космосе."); return;
    }
    if (state.time >= MAX_TIME) {
      endGame("lost", "Время вышло", "Прошло слишком много времени."); return;
    }
  }

  function endGame(status, title, text) {
    state.status = status; running = false; 
    engineThrusting = false; rcsLeft = false; rcsRight = false; rcsUp = false; rcsDown = false; rcsBrake = false;
    updateButtons(); updateHud(); showMessage(title, text); render();
  }

  landBtn.addEventListener("click", function() {
    if (state && state.status === "flying" && !landBtn.disabled) {
      endGame("won", "УСПЕШНАЯ ПОСАДКА!", "Вы мастерски посадили аппарат в жёлтой зоне!");
    }
  });

  function render() {
    var w = canvas.clientWidth, h = canvas.clientHeight;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = "#05060a"; ctx.fillRect(0, 0, w, h);
    drawStars();
    if (!state) return;

    var drawables = [
      { kind: "sphere", body: WORLD.earth, color1: "#2b6fd6", color2: "#1a4a94", label: "Земля" },
      { kind: "sphere", body: WORLD.moon,  color1: "#9aa4b8", color2: "#6a7386", label: "Луна" }
    ];
    for (var i = 0; i < state.zones.length; i++) drawables.push({ kind: "zone", zone: state.zones[i] });

    drawTrail();

    for (var j = 0; j < drawables.length; j++) {
      var d = drawables[j];
      var c = (d.kind === "sphere") ? project(d.body) : project(zoneCenterWorld(d.zone));
      d.depth = c ? c.depth : Infinity;
    }
    drawables.sort(function (a, b) { return b.depth - a.depth; });

    for (var k = 0; k < drawables.length; k++) {
      var item = drawables[k];
      if (item.kind === "sphere") drawSphere(item.body, item.color1, item.color2, item.label);
      else if (item.kind === "zone") drawZone(item.zone);
    }
    drawShip3D();
  }

  function drawStars() {
    ctx.fillStyle = "rgba(255,255,255,0.5)";
    for (var i = 0; i < 70; i++) ctx.fillRect(((i*137.5)%1000)/1000 * canvas.clientWidth, ((i*91.7)%700)/700 * canvas.clientHeight, 1.5, 1.5);
  }

  function drawSphere(body, color1, color2, label) {
    var p = project(body); if (!p) return;
    var r = body.r * p.scale; if (r < 1) return;

    var grad = ctx.createRadialGradient(p.x - r*0.3, p.y - r*0.3, r*0.1, p.x, p.y, r);
    grad.addColorStop(0, color1); grad.addColorStop(0.7, color2); grad.addColorStop(1, "#000000");
    ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, Math.PI*2); ctx.fillStyle = grad; ctx.fill();
    
    ctx.beginPath(); ctx.arc(p.x - r*0.2, p.y - r*0.2, r*0.15, 0, Math.PI*2); ctx.fillStyle = "rgba(255,255,255,0.2)"; ctx.fill();
    ctx.fillStyle = "rgba(255,255,255,0.85)"; ctx.font = "12px system-ui"; ctx.textAlign = "center"; ctx.fillText(label, p.x, p.y + r + 16);
  }

  function zoneCenterWorld(zone) {
    var m = WORLD.moon;
    return v3(m.x + zone.dir.x * m.r, m.y + zone.dir.y * m.r, m.z + zone.dir.z * m.r);
  }

  function drawZone(zone) {
    var m = WORLD.moon, centerW = zoneCenterWorld(zone);
    var n = zone.dir, t1 = v3(1, 0, 0);
    if (Math.abs(n.x) > 0.9) t1 = v3(0, 1, 0);
    var t2 = v3(n.y * t1.z - n.z * t1.y, n.z * t1.x - n.x * t1.z, n.x * t1.y - n.y * t1.x);
    var t2len = length(t2); t2.x /= t2len; t2.y /= t2len; t2.z /= t2len;
    var t1f = v3(t2.y * n.z - t2.z * n.y, t2.z * n.x - t2.x * n.z, t2.x * n.y - t2.y * n.x);

    var lines = [];
    for (var side = -1; side <= 1; side += 2) {
      var arcPoints = [];
      for (var j = 0; j <= 36; j++) {
        var lon = (j / 36) * Math.PI * 2;
        var lat = zone.width * side;
        var wx = m.x + m.r * (n.x * Math.cos(lat) + (t1f.x * Math.cos(lon) + t2.x * Math.sin(lon)) * Math.sin(lat));
        var wy = m.y + m.r * (n.y * Math.cos(lat) + (t1f.y * Math.cos(lon) + t2.y * Math.sin(lon)) * Math.sin(lat));
        var wz = m.z + m.r * (n.z * Math.cos(lat) + (t1f.z * Math.cos(lon) + t2.z * Math.sin(lon)) * Math.sin(lat));
        var proj = project(v3(wx, wy, wz));
        if (proj) arcPoints.push(proj);
      }
      lines.push(arcPoints);
    }

    var c = centerW;
    var toCam = v3(camera.target.x - c.x, camera.target.y - c.y, camera.target.z - c.z);
    var len = length(toCam) || 1; toCam.x /= len; toCam.y /= len; toCam.z /= len;
    var facing = toCam.x*n.x + toCam.y*n.y + toCam.z*n.z;
    var alpha = Math.max(0.15, Math.min(1, (facing + 0.3) / 1.3));

    ctx.strokeStyle = "rgba(255, 215, 0, " + alpha + ")"; ctx.lineWidth = 5;
    for (var l = 0; l < lines.length; l++) {
      var pts = lines[l];
      if (pts.length < 2) continue;
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (var k = 1; k < pts.length; k++) {
        if (pts[k].depth > camera.distance) { ctx.moveTo(pts[k].x, pts[k].y); continue; }
        ctx.lineTo(pts[k].x, pts[k].y);
      }
      ctx.stroke();
    }

    var labelP = project(centerW);
    if (labelP) {
      ctx.fillStyle = "rgba(255, 215, 0, " + alpha + ")"; ctx.font = "bold 14px system-ui"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText(String(zone.id), labelP.x, labelP.y);
    }
  }

  function drawTrail() {
    if (!state.trail || state.trail.length < 2) return;
    ctx.beginPath();
    var started = false;
    for (var i = 0; i < state.trail.length; i++) {
      var p = project(state.trail[i]);
      if (!p) { started = false; continue; }
      if (!started) { ctx.moveTo(p.x, p.y); started = true; }
      else ctx.lineTo(p.x, p.y);
    }
    ctx.strokeStyle = "rgba(120, 200, 255, 0.75)"; ctx.lineWidth = 1.5; ctx.stroke();
  }

  // --- 3D-отрисовка корабля ---
  function drawShip3D() {
    var s = state.ship;
    var size = 12; 
    
    var radYaw = state.yaw * Math.PI / 180;
    var radPitch = state.pitch * Math.PI / 180;

    var forward = v3(Math.cos(radPitch) * Math.cos(radYaw), Math.sin(radPitch), Math.cos(radPitch) * Math.sin(radYaw));
    var right = v3(Math.cos(radYaw + Math.PI/2), 0, Math.sin(radYaw + Math.PI/2));
    var up = v3(
      forward.y * right.z - forward.z * right.y,
      forward.z * right.x - forward.x * right.z,
      forward.x * right.y - forward.y * right.x
    );

    var nose = v3(s.x + forward.x * size, s.y + forward.y * size, s.z + forward.z * size);
    var baseCenter = v3(s.x - forward.x * size * 0.5, s.y - forward.y * size * 0.5, s.z - forward.z * size * 0.5);
    
    var bLeft = v3(baseCenter.x - right.x * size * 0.8 + up.x * size * 0.8, baseCenter.y - right.y * size * 0.8 + up.y * size * 0.8, baseCenter.z - right.z * size * 0.8 + up.z * size * 0.8);
    var bRight = v3(baseCenter.x + right.x * size * 0.8 + up.x * size * 0.8, baseCenter.y + right.y * size * 0.8 + up.y * size * 0.8, baseCenter.z + right.z * size * 0.8 + up.z * size * 0.8);
    var bBottom = v3(baseCenter.x - up.x * size * 0.8, baseCenter.y - up.y * size * 0.8, baseCenter.z - up.z * size * 0.8);

    var pNose = project(nose), pLeft = project(bLeft), pRight = project(bRight), pBottom = project(bBottom);
    if (!pNose || !pLeft || !pRight || !pBottom) return;

    var faces = [
      { p: [pNose, pLeft, pRight], color: "#e0e8f0", depth: (pNose.depth + pLeft.depth + pRight.depth) / 3 }, 
      { p: [pNose, pLeft, pBottom], color: "#a0b0c0", depth: (pNose.depth + pLeft.depth + pBottom.depth) / 3 }, 
      { p: [pNose, pRight, pBottom], color: "#c0d0e0", depth: (pNose.depth + pRight.depth + pBottom.depth) / 3 }, 
      { p: [pLeft, pRight, pBottom], color: "#8090a0", depth: (pLeft.depth + pRight.depth + pBottom.depth) / 3 }  
    ];
    faces.sort(function(a, b) { return b.depth - a.depth; });

    faces.forEach(function(face) {
      ctx.beginPath();
      ctx.moveTo(face.p[0].x, face.p[0].y);
      ctx.lineTo(face.p[1].x, face.p[1].y);
      ctx.lineTo(face.p[2].x, face.p[2].y);
      ctx.closePath();
      ctx.fillStyle = face.color; ctx.fill();
      ctx.strokeStyle = "rgba(0,0,0,0.2)"; ctx.lineWidth = 1; ctx.stroke();
    });

    if (engineThrusting && state.fuel > 0) {
      var flameTip = v3(s.x - forward.x * size * 1.8, s.y - forward.y * size * 1.8, s.z - forward.z * size * 1.8);
      var pFlameTip = project(flameTip);
      if (pFlameTip) {
        ctx.beginPath();
        ctx.moveTo(pBottom.x, pBottom.y);
        ctx.lineTo(pLeft.x, pLeft.y);
        ctx.lineTo(pFlameTip.x, pFlameTip.y);
        ctx.closePath();
        ctx.fillStyle = "#ff9e4e"; ctx.fill();
      }
    }
  }

  function loop(timestamp) {
    if (!lastTimestamp) lastTimestamp = timestamp;
    var dt = (timestamp - lastTimestamp) / 1000;
    lastTimestamp = timestamp; if (dt > 0.1) dt = 0.1;

    if (running && state && state.status === "flying") {
      accumulatedTime += dt;
      while (accumulatedTime >= STEP) {
        stepPhysics(STEP); accumulatedTime -= STEP;
        if (!running || state.status !== "flying") break;
      }
    }
    render();
    requestAnimationFrame(loop);
  }

  function startFlight() {
    if (!state || state.status === "flying" || state.status === "won" || state.status === "lost") return;
    state.status = "flying"; running = true; lastTimestamp = 0; accumulatedTime = 0;
    hideMessage(); updateButtons();
  }

  function resetGame() { resetState(); render(); }

  engineBtns.forEach(function(btn) {
    btn.addEventListener("click", function() {
      if (state && state.status === "flying") return;
      currentEngine = parseInt(btn.dataset.idx, 10);
      engineBtns.forEach(function(b) { b.classList.remove("active"); });
      btn.classList.add("active");
    });
  });

  fuelSlider.addEventListener("input", function() { fuelValue.textContent = fuelSlider.value; });

  burnBtn.addEventListener("mousedown", function() { if(state && state.status==="flying" && state.fuel>0) engineThrusting = true; });
  burnBtn.addEventListener("mouseup", function() { engineThrusting = false; });
  burnBtn.addEventListener("mouseleave", function() { engineThrusting = false; });
  burnBtn.addEventListener("touchstart", function(e) { e.preventDefault(); if(state && state.status==="flying" && state.fuel>0) engineThrusting = true; });
  burnBtn.addEventListener("touchend", function(e) { e.preventDefault(); engineThrusting = false; });

  function bindHold(btn, on, off) {
    btn.addEventListener("mousedown", function() { if(state && state.status==="flying" && state.fuel>0) on(); });
    btn.addEventListener("mouseup", off);
    btn.addEventListener("mouseleave", off);
    btn.addEventListener("touchstart", function(e) { e.preventDefault(); if(state && state.status==="flying" && state.fuel>0) on(); });
    btn.addEventListener("touchend", function(e) { e.preventDefault(); off(); });
  }
  
  bindHold(rcsLeftBtn, function(){ rcsLeft = true; }, function(){ rcsLeft = false; });
  bindHold(rcsRightBtn, function(){ rcsRight = true; }, function(){ rcsRight = false; });
  bindHold(rcsUpBtn, function(){ rcsUp = true; }, function(){ rcsUp = false; });
  bindHold(rcsDownBtn, function(){ rcsDown = true; }, function(){ rcsDown = false; });
  bindHold(rcsBrakeBtn, function(){ rcsBrake = true; }, function(){ rcsBrake = false; });

  startBtn.addEventListener("click", startFlight);
  resetBtn.addEventListener("click", resetGame);
  restartBtn.addEventListener("click", resetGame);

  document.addEventListener("keydown", function (e) {
    if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", " ", "Spacebar", "w", "a", "s", "d", "q", "e", "W", "A", "S", "D", "Q", "E"].includes(e.key)) {
      e.preventDefault();
    }
    
    if (e.key === "ArrowLeft" || e.key === "a" || e.key === "A") keys.left = true;
    if (e.key === "ArrowRight" || e.key === "d" || e.key === "D") keys.right = true;
    if (e.key === "q" || e.key === "Q") keys.up = true;
    if (e.key === "e" || e.key === "E") keys.down = true;
    if (e.key === "s" || e.key === "S" || e.key === "ArrowDown") keys.brake = true;
    
    if ((e.key === " " || e.key === "Spacebar" || e.key === "ArrowUp" || e.key === "w" || e.key === "W") && state && state.status === "flying" && state.fuel > 0) {
      engineThrusting = true;
    }
    if (e.key === "Enter") {
      if (state && state.status === "idle") startFlight();
      else if (state && (state.status === "won" || state.status === "lost")) resetGame();
    }
  });

  document.addEventListener("keyup", function (e) {
    if (e.key === "ArrowLeft" || e.key === "a" || e.key === "A") keys.left = false;
    if (e.key === "ArrowRight" || e.key === "d" || e.key === "D") keys.right = false;
    if (e.key === "q" || e.key === "Q") keys.up = false;
    if (e.key === "e" || e.key === "E") keys.down = false;
    if (e.key === "s" || e.key === "S" || e.key === "ArrowDown") keys.brake = false;
    if (e.key === " " || e.key === "Spacebar" || e.key === "ArrowUp" || e.key === "w" || e.key === "W") {
      engineThrusting = false;
    }
  });

  fuelValue.textContent = fuelSlider.value;
  engineBtns[1].classList.add("active");
  fitCanvas();
  resetState();
  requestAnimationFrame(loop);
})();
