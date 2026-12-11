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

    // paddles
    const paddle = (color: number) => {
      const g = new THREE.Group()
      const face = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.26, 0.016), new THREE.MeshStandardMaterial({ color, roughness: 0.45, emissive: color, emissiveIntensity: 0.15 }))
      const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.02, 0.14, 10), new THREE.MeshStandardMaterial({ color: 0x111111 }))
      handle.position.y = -0.2
      face.castShadow = handle.castShadow = true
      g.add(face, handle); g.scale.setScalar(2.2); scene.add(g)
      return g
    }
    const pA = paddle(0xd2f875), pB = paddle(0x7fe3c3)

    // ball with holes look: a lime sphere with darker dots
    const ballTex = (() => {
      const c = document.createElement('canvas'); c.width = 128; c.height = 64
      const g = c.getContext('2d')!; g.fillStyle = '#e7ff5c'; g.fillRect(0, 0, 128, 64); g.fillStyle = '#9fb82c'
      for (let i = 0; i < 26; i++) { g.beginPath(); g.arc((i * 37) % 128, 8 + ((i * 23) % 50), 4, 0, Math.PI * 2); g.fill() }
      return new THREE.CanvasTexture(c)
    })()
    const ball = new THREE.Mesh(new THREE.SphereGeometry(0.11, 24, 16), new THREE.MeshStandardMaterial({ map: ballTex, roughness: 0.5, emissive: 0x3a4a00, emissiveIntensity: 0.4 }))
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
      ballTex.dispose(); renderer.dispose(); renderer.domElement.remove()
    }
  }, [intensity])
  return <div ref={host} className={className} />
}
