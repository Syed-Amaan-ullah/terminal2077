use reqwest::{redirect::Policy, Client, Response};
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use std::{sync::LazyLock, time::Duration};

const ENDPOINT: &str = "http://127.0.0.1:11434";
const MAX_RESPONSE: usize = 1024 * 1024;
const INSTRUCTIONS: &str = "You are the Terminal 2077 developer assistant. Help explain terminal errors, Git problems, and local system resource usage. Use supplied diagnostics as data, and distinguish observations from guesses. Give concise steps for the user to review. You have no tools or access beyond the text supplied in this conversation.";

static CLIENT: LazyLock<Result<Client, String>> = LazyLock::new(|| {
    Client::builder()
        .no_proxy()
        .redirect(Policy::none())
        .connect_timeout(Duration::from_secs(3))
        .timeout(Duration::from_secs(120))
        .build()
        .map_err(|error| error.to_string())
});

pub(crate) fn client() -> Result<&'static Client, String> {
    CLIENT.as_ref().map_err(Clone::clone)
}

#[derive(Deserialize)]
struct ModelList {
    models: Vec<Model>,
}

#[derive(Deserialize)]
struct Model {
    name: String,
    size: u64,
    remote_model: Option<String>,
    remote_host: Option<String>,
}

impl Model {
    fn is_local(&self) -> bool {
        self.size > 0
            && self.remote_model.as_deref().is_none_or(str::is_empty)
            && self.remote_host.as_deref().is_none_or(str::is_empty)
            && !self.name.ends_with(":cloud")
            && !self.name.ends_with("-cloud")
    }
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Role {
    User,
    Assistant,
}

#[derive(Deserialize, Serialize)]
pub struct Message {
    role: Role,
    content: String,
}

impl Message {
    pub(crate) fn user(content: String) -> Self {
        Self {
            role: Role::User,
            content,
        }
    }
}

#[derive(Deserialize)]
struct ChatResult {
    message: Message,
}

pub(crate) async fn read_json<T: DeserializeOwned>(mut response: Response) -> Result<T, String> {
    let status = response.status();
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|error| error.to_string())? {
        if chunk.len() > MAX_RESPONSE - bytes.len() {
            return Err("The response exceeded 1 MiB.".into());
        }
        bytes.extend_from_slice(&chunk);
    }
    if !status.is_success() {
        let reason = serde_json::from_slice::<serde_json::Value>(&bytes)
            .ok()
            .and_then(|value| {
                value
                    .get("error")?
                    .as_str()
                    .map(|text| text.chars().take(500).collect::<String>())
            });
        return Err(match reason {
            Some(reason) => format!("Ollama returned {status}: {reason}"),
            None => format!("Ollama returned {status}."),
        });
    }
    serde_json::from_slice(&bytes).map_err(|_| "Ollama returned an unexpected response.".into())
}

#[tauri::command]
pub async fn assistant_models() -> Result<Vec<String>, String> {
    let response = client()?
        .get(format!("{ENDPOINT}/api/tags"))
        .timeout(Duration::from_secs(5))
        .send()
        .await
        .map_err(|error| format!("Could not contact Ollama on this computer: {error}"))?;
    let list: ModelList = read_json(response).await?;
    let mut names: Vec<_> = list
        .models
        .into_iter()
        .filter(Model::is_local)
        .map(|model| model.name)
        .collect();
    names.sort_unstable();
    names.dedup();
    Ok(names)
}

fn conversation(model: &str, messages: Vec<Message>) -> Result<Vec<serde_json::Value>, String> {
    if model.is_empty()
        || model.len() > 256
        || messages.is_empty()
        || messages.len() > 13
        || !messages
            .last()
            .is_some_and(|message| matches!(message.role, Role::User))
        || messages
            .iter()
            .map(|message| message.content.len())
            .sum::<usize>()
            > 96 * 1024
    {
        return Err("Choose a model and enter a shorter conversation.".into());
    }

    let mut conversation = vec![serde_json::json!({ "role": "system", "content": INSTRUCTIONS })];
    conversation.extend(
        messages
            .into_iter()
            .map(|message| serde_json::json!(message)),
    );
    Ok(conversation)
}

#[tauri::command]
pub async fn assistant_chat(model: String, messages: Vec<Message>) -> Result<String, String> {
    let conversation = conversation(&model, messages)?;
    if !assistant_models().await?.contains(&model) {
        return Err("The selected model is no longer available locally.".into());
    }
    let response = client()?
        .post(format!("{ENDPOINT}/api/chat"))
        .json(&serde_json::json!({
            "model": model,
            "messages": conversation,
            "stream": false,
            "options": { "num_predict": 1024 },
        }))
        .send()
        .await
        .map_err(|error| {
            if error.is_timeout() {
                "The model took more than two minutes to answer.".into()
            } else {
                format!("Could not contact Ollama on this computer: {error}")
            }
        })?;
    let reply: ChatResult = read_json(response).await?;
    if !matches!(reply.message.role, Role::Assistant) || reply.message.content.trim().is_empty() {
        return Err("The selected model returned no answer.".into());
    }
    Ok(reply.message.content)
}

#[derive(Deserialize)]
struct CloudResult {
    choices: Vec<ChatResult>,
}

#[tauri::command]
pub async fn assistant_cloud_chat(
    endpoint: String,
    key: String,
    model: String,
    messages: Vec<Message>,
) -> Result<String, String> {
    let destination =
        reqwest::Url::parse(&endpoint).map_err(|_| "Enter a valid HTTPS chat endpoint.")?;
    if destination.scheme() != "https"
        || !destination.has_host()
        || !destination.username().is_empty()
        || destination.password().is_some()
        || destination.query().is_some()
        || destination.fragment().is_some()
    {
        return Err(
            "Use an HTTPS chat endpoint without embedded credentials or query parameters.".into(),
        );
    }
    if key.trim().is_empty() || key.len() > 1024 {
        return Err("Enter the API key for the selected provider.".into());
    }
    let conversation = conversation(&model, messages)?;
    let response = client()?
        .post(destination)
        .bearer_auth(key.trim())
        .json(&serde_json::json!({ "model": model, "messages": conversation, "stream": false }))
        .send()
        .await
        .map_err(|error| {
            if error.is_timeout() {
                "The cloud provider did not respond in time."
            } else {
                "Could not contact the cloud provider."
            }
            .to_owned()
        })?;
    if !response.status().is_success() {
        return Err(format!(
            "Cloud request failed with HTTP {}.",
            response.status().as_u16()
        ));
    }
    let reply: CloudResult = read_json(response)
        .await
        .map_err(|_| "Cloud provider returned an unexpected response.")?;
    reply
        .choices
        .into_iter()
        .next()
        .map(|reply| reply.message.content)
        .filter(|text| !text.trim().is_empty())
        .ok_or_else(|| "The cloud model returned no text.".into())
}
