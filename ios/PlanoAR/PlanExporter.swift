import Foundation
import RoomPlan
import simd

// Formato que entiende la web (window.planoarReceiveScan)
struct PlanPoint: Codable { var x: Double; var y: Double }
struct PlanOpening: Codable { var type: String; var wall: Int; var t: Double; var width: Double }
struct PlanRoom: Codable { var name: String; var height: Double; var pts: [PlanPoint]; var openings: [PlanOpening] }
struct PlanScan: Codable { var source = "lidar"; var rooms: [PlanRoom] }

/// Convierte el resultado 3D de RoomPlan en un plano 2D: contorno de la habitación
/// (en metros, vista desde arriba: x → derecha, y → hacia abajo) más puertas y ventanas.
enum PlanExporter {
    typealias Seg = (SIMD2<Float>, SIMD2<Float>)

    static func json(for room: CapturedRoom) -> String {
        let plan = PlanScan(rooms: [makeRoom(room)])
        guard let data = try? JSONEncoder().encode(plan),
              let text = String(data: data, encoding: .utf8) else { return "{\"rooms\":[]}" }
        return text
    }

    static func makeRoom(_ room: CapturedRoom) -> PlanRoom {
        let walls = room.walls.map(segment(of:))
        let pts = chain(walls) ?? floorPolygon(room) ?? []
        let height = Double(room.walls.map { $0.dimensions.y }.max() ?? 2.5)

        var openings: [PlanOpening] = []
        if pts.count >= 3 {
            for s in room.doors { if let o = attach(s, to: pts, type: "door") { openings.append(o) } }
            for s in room.openings { if let o = attach(s, to: pts, type: "door") { openings.append(o) } }
            for s in room.windows { if let o = attach(s, to: pts, type: "window") { openings.append(o) } }
        }
        return PlanRoom(
            name: "Habitación (LiDAR)",
            height: round2(height),
            pts: pts.map { PlanPoint(x: round3(Double($0.x)), y: round3(Double($0.y))) },
            openings: openings)
    }

    /// Pared → segmento 2D en el suelo (x, z del mundo)
    static func segment(of s: CapturedRoom.Surface) -> Seg {
        let c = s.transform.columns.3
        let ax = s.transform.columns.0
        let center = SIMD2<Float>(c.x, c.z)
        let dir = simd_normalize(SIMD2<Float>(ax.x, ax.z))
        let half = s.dimensions.x / 2
        return (center - dir * half, center + dir * half)
    }

    /// Ordena las paredes encadenando sus extremos y calcula cada esquina
    /// como el cruce de dos paredes consecutivas.
    static func chain(_ segs: [Seg]) -> [SIMD2<Float>]? {
        guard segs.count >= 3 else { return nil }
        var used = Array(repeating: false, count: segs.count)
        var order: [Seg] = [segs[0]]
        used[0] = true
        var cur = segs[0].1
        for _ in 1..<segs.count {
            var best = -1
            var bestD = Float.greatestFiniteMagnitude
            var flip = false
            for (j, s) in segs.enumerated() where !used[j] {
                let da = simd_distance(cur, s.0), db = simd_distance(cur, s.1)
                if da < bestD { bestD = da; best = j; flip = false }
                if db < bestD { bestD = db; best = j; flip = true }
            }
            guard best >= 0, bestD < 0.6 else { return nil }
            used[best] = true
            let s: Seg = flip ? (segs[best].1, segs[best].0) : segs[best]
            order.append(s)
            cur = s.1
        }
        guard simd_distance(cur, order[0].0) < 0.6 else { return nil }
        let n = order.count
        return (0..<n).map { i in
            let p = order[(i + n - 1) % n], q = order[i]
            return intersect(p.0, p.1, q.0, q.1) ?? (p.1 + q.0) / 2
        }
    }

    static func intersect(_ a: SIMD2<Float>, _ b: SIMD2<Float>, _ c: SIMD2<Float>, _ d: SIMD2<Float>) -> SIMD2<Float>? {
        let r = b - a, s = d - c
        let den = r.x * s.y - r.y * s.x
        if abs(den) < 1e-4 { return nil }
        let t = ((c.x - a.x) * s.y - (c.y - a.y) * s.x) / den
        let p = a + r * t
        if simd_distance(p, b) > 1.0 { return nil } // paredes casi paralelas
        return p
    }

    /// Alternativa: contorno del suelo que da RoomPlan
    static func floorPolygon(_ room: CapturedRoom) -> [SIMD2<Float>]? {
        guard let floor = room.floors.first, floor.polygonCorners.count >= 3 else { return nil }
        return floor.polygonCorners.map { c in
            let w = floor.transform * SIMD4<Float>(c.x, c.y, c.z, 1)
            return SIMD2<Float>(w.x, w.z)
        }
    }

    /// Coloca una puerta o ventana sobre la pared más cercana del contorno
    static func attach(_ s: CapturedRoom.Surface, to pts: [SIMD2<Float>], type: String) -> PlanOpening? {
        let c = SIMD2<Float>(s.transform.columns.3.x, s.transform.columns.3.z)
        var bestWall = -1
        var bestDist = Float.greatestFiniteMagnitude
        var bestT: Float = 0
        for i in pts.indices {
            let a = pts[i], b = pts[(i + 1) % pts.count]
            let length = simd_distance(a, b)
            guard length > 0.01 else { continue }
            let dir = (b - a) / length
            let t = min(max(simd_dot(c - a, dir), 0), length)
            let d = simd_distance(a + dir * t, c)
            if d < bestDist { bestDist = d; bestWall = i; bestT = t }
        }
        guard bestWall >= 0, bestDist < 0.5 else { return nil }
        return PlanOpening(type: type, wall: bestWall, t: round3(Double(bestT)), width: round2(Double(s.dimensions.x)))
    }

    static func round2(_ v: Double) -> Double { (v * 100).rounded() / 100 }
    static func round3(_ v: Double) -> Double { (v * 1000).rounded() / 1000 }
}
