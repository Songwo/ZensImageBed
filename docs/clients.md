# 旧版客户端接入示例

以下沿用项目原有的调用方式。请从应用的密钥管理服务或环境变量读取真实凭据，并将示例地址换成管理站域名。新上传的图片须满足 [上传规则](../README.md#api)。

## Java 调用示例（OkHttp）

```java
MediaType MEDIA_TYPE = MediaType.parse("image/jpeg");

RequestBody fileBody = RequestBody.create(new File("/path/to/photo.jpg"), MEDIA_TYPE);

MultipartBody body = new MultipartBody.Builder()
    .setType(MultipartBody.FORM)
    .addFormDataPart("file", "photo.jpg", fileBody)
    .addFormDataPart("tags", "blog,article")
    .addFormDataPart("folder", "posts")
    .build();

Request request = new Request.Builder()
    .url("https://your-imagebed.com/api/upload/direct")
    .header("Authorization", "Bearer " + API_KEY)
    .post(body)
    .build();

try (Response response = client.newCall(request).execute()) {
    String json = response.body().string();
    // 从 json 中取 "url" 字段即为图片公开访问地址
}
```

## Spring Boot 示例（RestTemplate）

```java
@Service
public class ImageBedService {

    private static final String UPLOAD_URL = "https://your-imagebed.com/api/upload/direct";
    private static final String API_KEY = "zib_your_api_key_here";

    public String uploadImage(MultipartFile file) throws Exception {
        RestTemplate restTemplate = new RestTemplate();

        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.MULTIPART_FORM_DATA);
        headers.set("Authorization", "Bearer " + API_KEY);

        MultiValueMap<String, Object> body = new LinkedMultiValueMap<>();
        body.add("file", new MultipartInputStreamFileResource(
            file.getInputStream(), file.getOriginalFilename()));
        body.add("folder", "blog");

        HttpEntity<MultiValueMap<String, Object>> request = new HttpEntity<>(body, headers);
        ResponseEntity<Map> response = restTemplate.postForEntity(UPLOAD_URL, request, Map.class);

        return (String) response.getBody().get("url"); // 返回公开访问地址
    }
}
```

## Python 示例（requests）

```python
import requests

API_KEY = "zib_your_api_key_here"
UPLOAD_URL = "https://your-imagebed.com/api/upload/direct"

def upload_image(file_path: str, folder: str = "", tags: str = "") -> str:
    with open(file_path, "rb") as f:
        resp = requests.post(
            UPLOAD_URL,
            headers={"Authorization": f"Bearer {API_KEY}"},
            files={"file": f},
            data={"folder": folder, "tags": tags},
        )
    resp.raise_for_status()
    return resp.json()["url"]  # 返回公开访问地址

# 使用示例
url = upload_image("./photo.jpg", folder="blog", tags="python,demo")
print(url)
```

## curl 快速测试

```bash
curl -X POST https://your-imagebed.com/api/upload/direct \
  -H "Authorization: Bearer YOUR_API_KEY" \
  -F "file=@/path/to/photo.jpg" \
  -F "tags=test" \
  -F "folder=demo"
```

---
