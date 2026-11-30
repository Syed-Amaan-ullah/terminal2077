#[tauri::command]
pub async fn marketplace_catalog(url: String) -> Result<serde_json::Value, String> {
    let address =
        reqwest::Url::parse(url.trim()).map_err(|_| "Enter a valid HTTPS catalog URL.")?;
    if address.scheme() != "https"
        || !address.has_host()
        || !address.username().is_empty()
        || address.password().is_some()
        || address.fragment().is_some()
    {
        return Err("Use an HTTPS catalog URL without embedded credentials or fragments.".into());
    }
    let response = crate::assistant::client()?
        .get(address)
        .timeout(std::time::Duration::from_secs(12))
        .send()
        .await
        .map_err(|_| "Could not download the marketplace catalog.")?;
    if !response.status().is_success() {
        return Err(format!(
            "Catalog request returned HTTP {}.",
            response.status().as_u16()
        ));
    }
    crate::assistant::read_json(response)
        .await
        .map_err(|_| "The HTTPS catalog did not return valid JSON within the size limit.".into())
}
