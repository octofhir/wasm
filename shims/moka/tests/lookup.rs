use moka::{Equivalent, future::Cache};
use std::future::{Future, pending, ready};
use std::pin::pin;
use std::task::{Context, Poll, Waker};

#[derive(Hash)]
struct Query<'a>(&'a str, &'a str);

impl Equivalent<(String, String)> for Query<'_> {
    fn equivalent(&self, key: &(String, String)) -> bool {
        self.0 == key.0 && self.1 == key.1
    }
}

fn immediate<T>(future: impl Future<Output = T>) -> T {
    match pin!(future).poll(&mut Context::from_waker(Waker::noop())) {
        Poll::Ready(value) => value,
        Poll::Pending => panic!("unexpected wait on a cache hit or a ready initializer"),
    }
}

#[test]
fn borrowed_queries_share_cached_values_with_owned_keys() {
    let cache = Cache::new(8);
    let key = || (String::from("system"), String::from("code"));
    let query = Query("system", "code");
    assert!(immediate(cache.try_get_with(key(), ready(Err("retry")))).is_err());
    assert_eq!(immediate(cache.get(&query)), None);
    assert_eq!(
        immediate(cache.try_get_with(key(), ready(Ok::<_, ()>(7)))),
        Ok(7)
    );
    assert_eq!(immediate(cache.get(&query)), Some(7));
    assert_eq!(immediate(cache.get(&Query("other", "code"))), None);
    assert_eq!(immediate(cache.try_get_with::<()>(key(), pending())), Ok(7));
    immediate(cache.invalidate(&query));
    assert_eq!(cache.entry_count(), 0);
}
