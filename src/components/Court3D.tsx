import { useEffect, useRef } from 'react'
import * as THREE from 'three'

/**
 * A pickleball court in 3D: the ball arcs over the net between two paddles while the camera drifts slowly.
 * It draws at most 40 frames a second, pauses when off screen or in a hidden tab, and stops on unmount.
 */
export default function Court3D({ className = '', intensity = 1 }: { className?: string; intensity?: number }) {
  const host = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = host.current
    if (!el) return
    let renderer: THREE.WebGLRenderer
    try { renderer = new THREE.WebGLRenderer({ antialias: devicePixelRatio < 2, alpha: true, powerPreference: 'low-power' }) } catch { return }
    renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75))
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = THREE.PCFSoftShadowMap
    el.appendChild(renderer.domElement)
    renderer.domElement.setAttribute('aria-hidden', 'true')
    Object.assign(renderer.domElement.style, { width: '100%', height: '100%', display: 'block' })

    const scene = new THREE.Scene()
    scene.fog = new THREE.Fog(0x060c09, 16, 34)
    const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 80)

    scene.add(new THREE.HemisphereLight(0xdfffe0, 0x0b1a10, 0.9))
    const sun = new THREE.DirectionalLight(0xffffff, 1.6 * intensity)
    sun.position.set(6, 12, 5); sun.castShadow = true
    sun.shadow.mapSize.set(1024, 1024)
    Object.assign(sun.shadow.camera, { left: -9, right: 9, top: 9, bottom: -9 })
    scene.add(sun)
    const rim = new THREE.PointLight(0xd2f875, 18 * intensity, 18)
    rim.position.set(-4, 3, -6); scene.add(rim)

    // court 6.1 m x 13.4 m, kitchen 2.13 m each side of the net
    const W = 6.1, L = 13.4, K = 2.13
    const apron = new THREE.Mesh(new THREE.PlaneGeometry(W + 6, L + 8), new THREE.MeshStandardMaterial({ color: 0x0f2a1d, roughness: 0.95 }))
    apron.rotation.x = -Math.PI / 2; apron.receiveShadow = true; scene.add(apron)
    const court = new THREE.Mesh(new THREE.PlaneGeometry(W, L), new THREE.MeshStandardMaterial({ color: 0x1d5a8f, roughness: 0.8 }))
    court.rotation.x = -Math.PI / 2; court.position.y = 0.005; court.receiveShadow = true; scene.add(court)
    const kitchenMat = new THREE.MeshStandardMaterial({ color: 0x2a7a3f, roughness: 0.8 })
    for (const s of [-1, 1]) {
      const k = new THREE.Mesh(new THREE.PlaneGeometry(W, K), kitchenMat)
      k.rotation.x = -Math.PI / 2; k.position.set(0, 0.008, s * K / 2); k.receiveShadow = true; scene.add(k)
    }
    const lineMat = new THREE.MeshBasicMaterial({ color: 0xf2f7ee })
    const line = (w: number, l: number, x: number, z: number) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, l), lineMat); m.rotation.x = -Math.PI / 2; m.position.set(x, 0.012, z); scene.add(m)
    }
    const t = 0.05
    line(W, t, 0, -L / 2); line(W, t, 0, L / 2); line(t, L, -W / 2, 0); line(t, L, W / 2, 0)
    line(W, t, 0, -K); line(W, t, 0, K); line(t, L / 2 - K, 0, -(K + (L / 2 - K) / 2)); line(t, L / 2 - K, 0, K + (L / 2 - K) / 2)

    // net and posts
    const net = new THREE.Mesh(new THREE.PlaneGeometry(W + 0.6, 0.86, 30, 6), new THREE.MeshStandardMaterial({ color: 0x0a0f0c, transparent: true, opacity: 0.55, side: THREE.DoubleSide, wireframe: true }))
    net.position.set(0, 0.45, 0); scene.add(net)
    const tape = new THREE.Mesh(new THREE.BoxGeometry(W + 0.6, 0.06, 0.03), new THREE.MeshStandardMaterial({ color: 0xf5f5f0 }))
    tape.position.set(0, 0.9, 0); tape.castShadow = true; scene.add(tape)
    for (const s of [-1, 1]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.95, 12), new THREE.MeshStandardMaterial({ color: 0x1a1f1c, metalness: 0.6, roughness: 0.4 }))
      post.position.set(s * (W / 2 + 0.3), 0.47, 0); post.castShadow = true; scene.add(post)
    }

    // paddles: an elongated rounded face with an edge guard, a wrapped grip and a bold graphic, built at real size (in metres) then scaled up
    const textures: THREE.Texture[] = []
    const canvasTex = (w: number, h: number, draw: (g: CanvasRenderingContext2D) => void) => {
      const c = document.createElement('canvas'); c.width = w; c.height = h
      draw(c.getContext('2d')!)
      const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4
      textures.push(tex); return tex
    }
    // face outline: 19 cm wide, 29 cm long, rounded head, short throat into the handle
    const FW = 0.095, FY0 = 0, FY1 = 0.29
    const faceShape = new THREE.Shape()
    faceShape.moveTo(-0.032, FY0 - 0.012)
    faceShape.bezierCurveTo(-0.07, FY0, -FW, FY0 + 0.02, -FW, FY0 + 0.07)
    faceShape.lineTo(-FW, FY1 - 0.06)
    faceShape.bezierCurveTo(-FW, FY1 - 0.005, -FW + 0.03, FY1, 0, FY1)
    faceShape.bezierCurveTo(FW - 0.03, FY1, FW, FY1 - 0.005, FW, FY1 - 0.06)
    faceShape.lineTo(FW, FY0 + 0.07)
    faceShape.bezierCurveTo(FW, FY0 + 0.02, 0.07, FY0, 0.032, FY0 - 0.012)
    faceShape.lineTo(-0.032, FY0 - 0.012)
    const faceDepth = 0.008
    const faceGeo = new THREE.ExtrudeGeometry(faceShape, { depth: faceDepth, bevelEnabled: true, bevelThickness: 0.003, bevelSize: 0.004, bevelSegments: 3, curveSegments: 18 })
    faceGeo.translate(0, 0, -faceDepth / 2)
    // map the face picture onto the flat sides (their uvs are the x, y positions)
    const faceArt = (main: string, accent: string) => canvasTex(256, 384, g => {
      const W2 = 256, H2 = 384
      g.fillStyle = '#0d1411'; g.fillRect(0, 0, W2, H2)
      // carbon weave
      for (let y = 0; y < H2; y += 8) for (let x = 0; x < W2; x += 8) { g.fillStyle = ((x + y) / 8) % 2 ? '#141d18' : '#0f1713'; g.fillRect(x, y, 8, 8) }
      // bold curved stripes across the face
      const band = (y: number, h: number, bend: number, c: string) => {
        g.fillStyle = c; g.beginPath()
        g.moveTo(-40, y + bend); g.quadraticCurveTo(W2 / 2, y - bend, W2 + 40, y - bend * 0.6)
        g.lineTo(W2 + 40, y - bend * 0.6 + h); g.quadraticCurveTo(W2 / 2, y - bend + h * 1.2, -40, y + bend + h); g.closePath(); g.fill()
      }
      band(70, 52, 34, main); band(150, 30, 40, accent); band(205, 40, 46, main)
      // a soft sheen across the top
      const sheen = g.createLinearGradient(0, 0, W2, H2); sheen.addColorStop(0.25, 'rgba(255,255,255,0)'); sheen.addColorStop(0.4, 'rgba(255,255,255,0.14)'); sheen.addColorStop(0.55, 'rgba(255,255,255,0)')
      g.fillStyle = sheen; g.fillRect(0, 0, W2, H2)
      // a small ball mark near the throat (round, so it reads the same from both sides)
      g.fillStyle = main; g.beginPath(); g.arc(W2 / 2, H2 - 44, 15, 0, Math.PI * 2); g.fill()
      g.fillStyle = '#0d1411'
      for (const [dx, dy] of [[0, 0], [-7, -6], [7, -6], [-7, 6], [7, 6]]) { g.beginPath(); g.arc(W2 / 2 + dx, H2 - 44 + dy, 2.6, 0, Math.PI * 2); g.fill() }
    })
    const mapFace = (tex: THREE.Texture) => {
      const minX = -FW - 0.004, minY = FY0 - 0.016, w = 2 * (FW + 0.004), h = FY1 + 0.004 - minY
      tex.repeat.set(1 / w, 1 / h); tex.offset.set(-minX / w, -minY / h); return tex
    }
    // octagonal handle with an overlapping wrap
    const gripTex = (color: string, line: string) => {
      const t = canvasTex(64, 128, g => {
        g.fillStyle = color; g.fillRect(0, 0, 64, 128)
        g.strokeStyle = line; g.lineWidth = 5
        for (let y = -64; y < 192; y += 18) { g.beginPath(); g.moveTo(0, y); g.lineTo(64, y + 40); g.stroke() }
      })
      t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(2, 1); return t
    }
    const edgeMat = new THREE.MeshPhysicalMaterial({ color: 0x0b0f0d, roughness: 0.35, clearcoat: 0.6 })
    const paddle = (main: string, accent: string, gripColor: string, gripLine: string) => {
      const g = new THREE.Group()
      const faceMat = new THREE.MeshPhysicalMaterial({ map: mapFace(faceArt(main, accent)), roughness: 0.42, metalness: 0.05, clearcoat: 1, clearcoatRoughness: 0.22 })
      const face = new THREE.Mesh(faceGeo, [faceMat, edgeMat])
      const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.0155, 0.0165, 0.13, 8, 1), new THREE.MeshStandardMaterial({ map: gripTex(gripColor, gripLine), roughness: 0.85 }))
      handle.scale.z = 0.8; handle.position.y = -0.077
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.019, 0.017, 0.014, 8), new THREE.MeshStandardMaterial({ color: 0x0b0f0d, roughness: 0.4 }))
      cap.scale.z = 0.8; cap.position.y = -0.148
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.0175, 0.0022, 6, 16), new THREE.MeshBasicMaterial({ color: main }))
      ring.rotation.x = Math.PI / 2; ring.scale.y = 0.8; ring.position.y = -0.141
      face.castShadow = handle.castShadow = cap.castShadow = true
      // centre the paddle on the middle of its face so it swings like it is held
      const inner = new THREE.Group(); inner.add(face, handle, cap, ring); inner.position.y = -0.1
      g.add(inner); g.scale.setScalar(2.6); scene.add(g)
      return g
    }
    const pA = paddle('#d2f875', '#f5fff0', '#f2f2ee', '#c9ccc6'), pB = paddle('#4fb3ff', '#7fe3c3', '#141816', '#2c332f')

    // the ball: bright yellow with round holes spread evenly over it (40 holes, like an outdoor ball)
    const ballTex = canvasTex(512, 256, g => {
      g.fillStyle = '#e8ff3a'; g.fillRect(0, 0, 512, 256)
      const shade = g.createLinearGradient(0, 0, 0, 256); shade.addColorStop(0, 'rgba(255,255,255,0.08)'); shade.addColorStop(1, 'rgba(0,0,0,0.08)')
      g.fillStyle = shade; g.fillRect(0, 0, 512, 256)
      const N = 40, golden = Math.PI * (3 - Math.sqrt(5))
      for (let i = 0; i < N; i++) {
        const y = 1 - (i + 0.5) / N * 2, lat = Math.asin(y), lon = (i * golden) % (Math.PI * 2)
        const u = lon / (Math.PI * 2) * 512, v = (0.5 - lat / Math.PI) * 256
        const r = 13, rx = Math.min(r / Math.max(Math.cos(lat), 0.12), 256), ry = r
        for (const du of [-512, 0, 512]) {
          g.fillStyle = '#c9de1f'; g.beginPath(); g.ellipse(u + du, v, rx * 1.35, ry * 1.35, 0, 0, Math.PI * 2); g.fill()
          g.fillStyle = '#3b4708'; g.beginPath(); g.ellipse(u + du, v, rx, ry, 0, 0, Math.PI * 2); g.fill()
          g.fillStyle = '#1c2203'; g.beginPath(); g.ellipse(u + du + rx * 0.15, v + ry * 0.15, rx * 0.65, ry * 0.65, 0, 0, Math.PI * 2); g.fill()
        }
      }
      // moulding seam round the middle
      g.fillStyle = 'rgba(120,140,10,0.55)'; g.fillRect(0, 127, 512, 2)
    })
    const ball = new THREE.Mesh(new THREE.SphereGeometry(0.11, 32, 20), new THREE.MeshPhysicalMaterial({ map: ballTex, roughness: 0.38, clearcoat: 0.5, clearcoatRoughness: 0.3, emissive: 0x3a4a00, emissiveIntensity: 0.35 }))
    ball.castShadow = true; scene.add(ball)
    const trail = Array.from({ length: 10 }, (_, i) => {
      const m = new THREE.Mesh(new THREE.SphereGeometry(0.09 * (1 - i / 12), 10, 8), new THREE.MeshBasicMaterial({ color: 0xd2f875, transparent: true, opacity: 0.25 * (1 - i / 10) }))
      scene.add(m); return m
    })
    const past: THREE.Vector3[] = []

    const resize = () => {
      const w = el.clientWidth || 1, h = el.clientHeight || 1
      renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix()
    }
    resize()
    const ro = new ResizeObserver(resize); ro.observe(el)

    let visible = true
    const io = new IntersectionObserver(([e]) => { visible = !!e?.isIntersecting }); io.observe(el)

    // one rally shot takes 1.5 s; the ball lands in different spots so it looks like play
    const shot = 1.5
    const spot = (n: number, side: number) => new THREE.Vector3(Math.sin(n * 2.3) * 1.8, 0.9, side * (3.2 + Math.cos(n * 1.7) * 2.2))
    let raf = 0, last = 0
    const t0 = performance.now()
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick)
      if (!visible || document.hidden || now - last < 25) return
      last = now
      const s = (now - t0) / 1000
      const n = Math.floor(s / shot), f = (s % shot) / shot
      const from = spot(n, n % 2 ? 1 : -1), to = spot(n + 1, n % 2 ? -1 : 1)
      const p = from.clone().lerp(to, f)
      p.y = 0.9 + Math.sin(f * Math.PI) * 2.1 - (f > 0.82 ? (f - 0.82) * 2 : 0)
      ball.position.copy(p); ball.rotation.x += 0.25; ball.rotation.z += 0.12
      past.unshift(p.clone()); if (past.length > trail.length * 2) past.pop()
      trail.forEach((m, i) => { const q = past[i * 2]; if (q) m.position.copy(q) })
      const hitter = n % 2 ? pB : pA, other = n % 2 ? pA : pB
      const swing = Math.max(0, 1 - f * 4)
      hitter.position.set(from.x + 0.35, 0.95, from.z + Math.sign(from.z) * 0.25); hitter.rotation.set(-0.3 - swing * 0.9, 0, Math.sign(from.z) * 0.4)
      other.position.lerp(new THREE.Vector3(to.x + 0.35, 0.95, to.z + Math.sign(to.z) * 0.25), 0.06); other.rotation.set(-0.3, 0, Math.sign(to.z) * 0.4)
      const a = s * 0.12
      camera.position.set(Math.sin(a) * 9.5, 5.6 + Math.sin(s * 0.3) * 0.4, Math.cos(a) * 9.5 + 1)
      camera.lookAt(0, 0.6, 0)
      renderer.render(scene, camera)
    }
    raf = requestAnimationFrame(tick)

    return () => {
      cancelAnimationFrame(raf); ro.disconnect(); io.disconnect()
      scene.traverse(o => {
        const m = o as THREE.Mesh
        m.geometry?.dispose()
        const mat = m.material as THREE.Material | THREE.Material[] | undefined
        ;(Array.isArray(mat) ? mat : mat ? [mat] : []).forEach(x => x.dispose())
      })
      textures.forEach(x => x.dispose()); renderer.dispose(); renderer.domElement.remove()
    }
  }, [intensity])
  return <div ref={host} className={className} />
}
