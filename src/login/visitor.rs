//! Which address a request comes from, for the limit on wrong passwords.

use std::net::{IpAddr, Ipv6Addr, SocketAddr};
use std::sync::{Arc, Once};

use anyhow::anyhow;
use axum::Router;
use axum::extract::{ConnectInfo, Request};
use axum::http::HeaderMap;
use axum::middleware::{self, Next};

use super::is_proxied;

const VISITOR_HEADER: &str = "cf-connecting-ip";

/// Where the tunnel connects from. Only what arrives from there may say who the visitor is, as
/// anyone else could write any address.
#[derive(Clone, Debug, PartialEq)]
pub enum Tunnel {
    /// Nothing else can reach the server.
    Everything,
    From(Arc<[IpAddr]>),
}

impl Tunnel {
    /// From `BLOCK_TUNNEL_FROM`: `all`, or IP addresses joined with ",".
    pub fn parse(value: &str) -> anyhow::Result<Self> {
        if value.trim() == "all" {
            return Ok(Self::Everything);
        }
        let entries = value.split(',').map(str::trim).filter(|e| !e.is_empty());
        let from = entries.map(|entry| {
            let ip: Result<IpAddr, _> = entry.parse();
            ip.map(|ip| ip.to_canonical()).map_err(|_| {
                anyhow!("BLOCK_TUNNEL_FROM has a bad entry \"{entry}\": use an IP address, or all")
            })
        });
        Ok(Self::From(from.collect::<anyhow::Result<_>>()?))
    }

    fn is(&self, peer: IpAddr) -> bool {
        match self {
            Self::Everything => true,
            Self::From(ips) => ips.contains(&peer),
        }
    }

    /// Whoever sent this, or none where that cannot be told: many people may share a proxy that
    /// is not listed, and must not be counted as one.
    fn visitor(&self, peer: IpAddr, headers: &HeaderMap) -> Option<IpAddr> {
        let peer = peer.to_canonical();
        if !is_proxied(headers) {
            return Some(peer);
        }
        let mut values = headers.get_all(VISITOR_HEADER).iter();
        let (Some(value), None) = (values.next(), values.next()) else {
            return None;
        };
        let told = value.to_str().ok()?.trim().parse::<IpAddr>().ok()?;
        if !self.is(peer) {
            static TOLD: Once = Once::new();
            TOLD.call_once(|| {
                tracing::warn!(
                    "{peer} says who its visitors are: if it is your Cloudflare tunnel, set \
                     BLOCK_TUNNEL_FROM={peer} to limit wrong passwords for each of them"
                );
            });
            return None;
        }
        Some(told.to_canonical())
    }
}

/// The visitor of a request. One home or phone has a whole /64 of IPv6 to pick from, so that
/// counts as one.
#[derive(Clone, Copy)]
pub struct Visitor(pub IpAddr);

impl Visitor {
    fn new(ip: IpAddr) -> Self {
        Self(match ip {
            IpAddr::V6(ip) => Ipv6Addr::from_bits(ip.to_bits() >> 64 << 64).into(),
            ip @ IpAddr::V4(_) => ip,
        })
    }
}

/// Tells the handlers of `app` who the visitor is.
pub fn told_to(app: Router, tunnel: Tunnel) -> Router {
    app.layer(middleware::from_fn(
        move |mut request: Request, next: Next| {
            let peer = request.extensions().get::<ConnectInfo<SocketAddr>>();
            let visitor = peer.and_then(|peer| tunnel.visitor(peer.0.ip(), request.headers()));
            if let Some(ip) = visitor {
                request.extensions_mut().insert(Visitor::new(ip));
            }
            next.run(request)
        },
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn visitor(tunnel: &str, peer: &str, headers: &[(&'static str, &str)]) -> Option<String> {
        let mut map = HeaderMap::new();
        for (name, value) in headers {
            map.append(*name, value.parse().unwrap());
        }
        let tunnel = Tunnel::parse(tunnel).unwrap();
        let ip = tunnel.visitor(peer.parse().unwrap(), &map)?;
        Some(Visitor::new(ip).0.to_string())
    }

    #[test]
    fn only_the_tunnel_may_say_who_the_visitor_is() {
        let told = [("cf-connecting-ip", "203.0.113.9")];
        let some = |ip: &str| Some(ip.to_string());
        assert_eq!(
            visitor("192.168.1.5", "192.168.1.5", &told),
            some("203.0.113.9")
        );
        assert_eq!(visitor("all", "172.18.0.3", &told), some("203.0.113.9"));
        assert_eq!(
            visitor("::1, 192.168.1.5", "::ffff:192.168.1.5", &told),
            some("203.0.113.9")
        );
        // From anywhere else the address may be made up.
        assert_eq!(visitor("192.168.1.5", "192.168.1.6", &told), None);
        assert_eq!(visitor("", "192.168.1.5", &told), None);
        // Another proxy, two addresses, or none that is one.
        assert_eq!(
            visitor("all", "127.0.0.1", &[("x-forwarded-for", "203.0.113.9")]),
            None
        );
        assert_eq!(visitor("all", "127.0.0.1", &[told[0], told[0]]), None);
        assert_eq!(
            visitor("all", "127.0.0.1", &[("cf-connecting-ip", "me")]),
            None
        );
        // Straight from home.
        assert_eq!(visitor("", "::ffff:192.168.1.7", &[]), some("192.168.1.7"));
        let six = [("cf-connecting-ip", "2001:db8:1:2:3:4:5:6")];
        assert_eq!(visitor("all", "127.0.0.1", &six), some("2001:db8:1:2::"));
        assert!(Tunnel::parse("192.168.1.0/24").is_err());
    }
}
