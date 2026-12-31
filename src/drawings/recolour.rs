//! Recolours an exercise drawing for the dark theme: no background or floor shadow, light outlines,
//! dark skin, grey shorts and equipment, and the worked muscles in the accent. Flat areas map colour
//! to colour; the soft pixels between them are rebuilt as the same blend of the new colours, so no
//! pale halo is left.

use std::collections::HashMap;

type Rgb = [f64; 3];

/// Part of a picture, as fractions of its width and height: left, top, right, bottom.
pub type Region = [f64; 4];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Crop {
    pub x: u32,
    pub y: u32,
    pub width: u32,
    pub height: u32,
}

/// The dark theme's card, which the muscle shades lean towards.
const CARD: &str = "#191919";
/// The muscle shades take the skin's colour: what a drawing without a worked muscle is made of.
const NO_MUSCLE: &str = "#26262a";
/// At or under this alpha lie the floor shadow and its rim.
const SHADOW: f64 = 34.0;
const SOLID: u8 = 250;

fn hex(text: &str) -> Rgb {
    [1, 3, 5].map(|i| {
        let pair = text.get(i..i + 2).unwrap_or("00");
        f64::from(u8::from_str_radix(pair, 16).unwrap_or(0))
    })
}

fn mix(a: Rgb, b: Rgb, t: f64) -> Rgb {
    [0, 1, 2].map(|i| a[i] + (b[i] - a[i]) * t)
}

fn dist(a: Rgb, b: Rgb) -> f64 {
    (0..3).map(|i| (a[i] - b[i]).powi(2)).sum()
}

fn byte(v: f64) -> u8 {
    v.round_ties_even().clamp(0.0, 255.0) as u8
}

/// Each colour of the original and what it becomes; the first is the outline.
fn palette(accent: &str) -> [(Rgb, Rgb); 14] {
    let a = hex(accent);
    let line = hex("#c6c6cc");
    let skin = hex("#26262a");
    let gear = hex("#5b5b62");
    [
        ([15.0, 16.0, 48.0], line),
        ([255.0, 255.0, 255.0], skin),
        ([15.0, 39.0, 82.0], hex("#57575f")),
        ([204.0, 204.0, 204.0], gear),
        ([146.0, 147.0, 150.0], gear),
        ([102.0, 102.0, 102.0], hex("#47474d")),
        ([74.0, 74.0, 77.0], hex("#3b3b41")),
        ([237.0, 86.0, 111.0], a),
        ([189.0, 43.0, 76.0], mix(a, hex(CARD), 0.3)),
        ([243.0, 149.0, 165.0], mix(a, skin, 0.45)),
        ([248.0, 191.0, 201.0], mix(a, skin, 0.6)),
        ([34.0, 31.0, 31.0], line),
        // weight stacks in a few of the drawings
        ([177.0, 177.0, 177.0], gear),
        ([0.0, 0.0, 0.0], hex("#47474d")),
    ]
}

/// The closest blend of two of the colours in `list` (a bit each), and how far off it is.
fn blend(colours: &[(Rgb, Rgb); 14], list: u16, c: Rgb) -> (f64, Rgb) {
    let mut best = (f64::INFINITY, 0, 0, 0.0);
    let of = |bits: u16| (0..14).filter(move |i| bits & (1 << i) != 0);
    for i in of(list) {
        for j in of(list).filter(|&j| j >= i) {
            let (a, z) = (colours[i].0, colours[j].0);
            let step = [z[0] - a[0], z[1] - a[1], z[2] - a[2]];
            let len: f64 = step.iter().map(|v| v * v).sum();
            let along: f64 = (0..3).map(|k| (c[k] - a[k]) * step[k]).sum();
            let t = if len > 0.0 {
                (along / len).clamp(0.0, 1.0)
            } else {
                0.0
            };
            let off = dist(mix(a, z, t), c);
            if off < best.0 {
                best = (off, i, j, t);
            }
        }
    }
    let (off, i, j, t) = best;
    (off, mix(colours[i].1, colours[j].1, t))
}

/// Recolours RGBA pixels in place; returns the part with something in it.
pub fn recolour(data: &mut [u8], w: usize, h: usize, accent: &str) -> Option<Crop> {
    let colours = palette(accent);
    let src = data.to_vec();
    let at = |q: usize| [0, 1, 2].map(|i| f64::from(src[q + i]));

    // Pixels inside an area of one known colour.
    let mut flat = vec![-1i8; w * h];
    for y in 1..h.saturating_sub(1) {
        for x in 1..w.saturating_sub(1) {
            let k = y * w + x;
            let q = k * 4;
            if src[q + 3] < SOLID {
                continue;
            }
            let own = at(q);
            let mut best = None;
            let mut near = 60.0;
            for (i, (from, _)) in colours.iter().enumerate() {
                let d = dist(*from, own);
                if d < near {
                    near = d;
                    best = Some(i);
                }
            }
            let same = |n: usize| src[n + 3] >= SOLID && dist(at(n), own) < 30.0;
            if let Some(best) = best
                && [q - 4, q + 4, q - w * 4, q + w * 4].into_iter().all(same)
            {
                flat[k] = best as i8;
            }
        }
    }

    // The flat colours close to a soft pixel, a bit each.
    let around = |x: usize, y: usize| {
        let mut found = 0u16;
        for reach in [3, 6] {
            if found.count_ones() >= 2 {
                break;
            }
            for j in y.saturating_sub(reach)..=(y + reach).min(h - 1) {
                for i in x.saturating_sub(reach)..=(x + reach).min(w - 1) {
                    let f = flat[j * w + i];
                    if f >= 0 {
                        found |= 1 << f;
                    }
                }
            }
        }
        found
    };

    // black counts only where it fills an area: a thin black stroke is a line
    let every = colours
        .iter()
        .enumerate()
        .filter(|(_, (from, _))| from.iter().any(|&v| v > 0.0))
        .fold(0u16, |bits, (i, _)| bits | (1 << i));
    let mut blended: HashMap<u64, Rgb> = HashMap::new();
    let (mut left, mut top, mut right, mut bottom) = (w, h, 0, 0);
    let mut any = false;
    for y in 0..h {
        for x in 0..w {
            let k = y * w + x;
            let q = k * 4;
            let mut alpha = f64::from(src[q + 3]);
            if src[q + 3] < SOLID {
                alpha = (((alpha - SHADOW) * 255.0) / (255.0 - SHADOW)).max(0.0);
            }
            data[q + 3] = byte(alpha);
            if data[q + 3] == 0 {
                continue;
            }
            let to = if flat[k] >= 0 {
                colours[flat[k] as usize].1
            } else {
                let mut found = around(x, y);
                if src[q + 3] < SOLID {
                    found |= 1;
                }
                // the same colour among the same neighbours comes out the same: work it out once
                let rgb = u32::from_be_bytes([0, src[q], src[q + 1], src[q + 2]]);
                let key = (u64::from(rgb) << 16) | u64::from(found);
                *blended.entry(key).or_insert_with(|| {
                    let mut best = blend(&colours, found, at(q));
                    if best.0 > 200.0 {
                        let wider = blend(&colours, every, at(q));
                        if wider.0 < best.0 {
                            best = wider;
                        }
                    }
                    best.1
                })
            };
            data[q..q + 3].copy_from_slice(&to.map(byte));
            if data[q + 3] > 60 {
                any = true;
                left = left.min(x);
                right = right.max(x);
                top = top.min(y);
                bottom = bottom.max(y);
            }
        }
    }
    any.then(|| Crop {
        x: left as u32,
        y: top as u32,
        width: (right - left + 1) as u32,
        height: (bottom - top + 1) as u32,
    })
}

/// For a drawing that marks more than the exercise is for: the accent stays inside `keep` only.
pub fn recolour_within(
    data: &mut [u8],
    w: usize,
    h: usize,
    accent: &str,
    keep: Region,
) -> Option<Crop> {
    let mut plain = data.to_vec();
    recolour(&mut plain, w, h, NO_MUSCLE);
    let crop = recolour(data, w, h, accent);
    let [left, top, right, bottom] = keep;
    for y in 0..h {
        for x in 0..w {
            let (fx, fy) = (x as f64, y as f64);
            let (wide, high) = (w as f64, h as f64);
            if fx >= left * wide && fx < right * wide && fy >= top * high && fy < bottom * high {
                continue;
            }
            let q = (y * w + x) * 4;
            data[q..q + 4].copy_from_slice(&plain[q..q + 4]);
        }
    }
    crop
}
