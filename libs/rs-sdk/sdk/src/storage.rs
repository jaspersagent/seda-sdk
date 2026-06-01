//! Storage operations for persisting data across oracle program executions.

use std::collections::BTreeMap;

use serde::Serialize;

use crate::promise::PromiseStatus;

#[derive(Serialize)]
struct StorageReadAction {
    keys: Vec<String>,
}

#[derive(Serialize)]
struct StorageWriteAction {
    values: BTreeMap<String, String>,
}

#[derive(Serialize)]
struct StorageDeleteAction {
    keys: Vec<String>,
}

/// Writes multiple key-value pairs to storage.
pub fn storage_write(entries: &[(&[u8], &[u8])]) {
    let values: BTreeMap<String, String> = entries.iter().map(|(k, v)| (hex::encode(k), hex::encode(v))).collect();

    let action = StorageWriteAction { values };
    let action_json = serde_json::to_string(&action).unwrap();

    let result_length = unsafe { super::raw::storage_write(action_json.as_ptr(), action_json.len() as u32) };
    let mut result_data = vec![0u8; result_length as usize];
    unsafe {
        super::raw::call_result_write(result_data.as_mut_ptr(), result_length);
    }
}

/// Reads multiple keys from storage. Returns a map containing every
/// requested key — the value is `Some(bytes)` if the key exists,
/// or `None` if it does not.
pub fn storage_read(keys: &[&[u8]]) -> BTreeMap<String, Option<Vec<u8>>> {
    let action = StorageReadAction {
        keys: keys.iter().map(|k| hex::encode(k)).collect(),
    };
    let action_json = serde_json::to_string(&action).unwrap();

    let result_length = unsafe { super::raw::storage_read(action_json.as_ptr(), action_json.len() as u32) };
    let mut result_data = vec![0u8; result_length as usize];
    unsafe {
        super::raw::call_result_write(result_data.as_mut_ptr(), result_length);
    }

    let promise_status: PromiseStatus =
        serde_json::from_slice(&result_data).expect("Could not deserialize storage_read response");

    match promise_status {
        PromiseStatus::Fulfilled(Some(bytes)) if !bytes.is_empty() => {
            serde_json::from_slice(&bytes).expect("Could not deserialize storage read map")
        }
        _ => BTreeMap::new(),
    }
}

/// Deletes multiple keys from storage.
pub fn storage_delete(keys: &[&[u8]]) {
    let action = StorageDeleteAction {
        keys: keys.iter().map(|k| hex::encode(k)).collect(),
    };
    let action_json = serde_json::to_string(&action).unwrap();

    let result_length = unsafe { super::raw::storage_delete(action_json.as_ptr(), action_json.len() as u32) };
    let mut result_data = vec![0u8; result_length as usize];
    
    unsafe {
        super::raw::call_result_write(result_data.as_mut_ptr(), result_length);
    }
}
