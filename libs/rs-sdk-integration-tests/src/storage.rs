use seda_sdk_rs::{bytes::ToBytes, process::Process, storage_delete, storage_read, storage_write};

pub fn test_storage_write() {
    storage_write(&[(b"key_a", b"value_a"), (b"key_b", b"value_b")]);
    Process::success(&"ok".to_bytes());
}

pub fn test_storage_read() {
    storage_write(&[(b"r1", b"alpha"), (b"r2", b"beta")]);

    let result = storage_read(&[b"r1", b"r2", b"missing"]);

    let r1_key = hex::encode(b"r1");
    let r2_key = hex::encode(b"r2");
    let missing_key = hex::encode(b"missing");

    if result.get(&r1_key).and_then(|v| v.as_deref()) != Some(b"alpha".as_slice()) {
        Process::error(&"r1 mismatch".to_bytes());
    }

    if result.get(&r2_key).and_then(|v| v.as_deref()) != Some(b"beta".as_slice()) {
        Process::error(&"r2 mismatch".to_bytes());
    }
    
    if result.get(&missing_key) != Some(&None) {
        Process::error(&"missing key should be present as None".to_bytes());
    }

    Process::success(&"ok".to_bytes());
}

pub fn test_storage_delete() {
    storage_write(&[(b"d1", b"one"), (b"d2", b"two")]);
    storage_delete(&[b"d1"]);

    let result = storage_read(&[b"d1", b"d2"]);

    let d1_key = hex::encode(b"d1");
    let d2_key = hex::encode(b"d2");

    if result.get(&d1_key) != Some(&None) {
        Process::error(&"d1 should be None after delete".to_bytes());
    }
    if result.get(&d2_key).and_then(|v| v.as_deref()) != Some(b"two".as_slice()) {
        Process::error(&"d2 should still exist".to_bytes());
    }

    Process::success(&"ok".to_bytes());
}
