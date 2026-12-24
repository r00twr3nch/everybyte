# everybyte

**Enter’a bas. Her byte’ı gör.**

[![Oynatıcı: Enter’a basılıyor, şerit kablo katman katman yanıyor ve her adımın kaydedilmiş byte’ları açıklanıyor](docs/images/everybyte.gif)](https://r00twr3nch.github.io/everybyte/)

*Bir adres yazıp Enter’a bastıktan sonra ne olur?* Klasik mülakat sorusu. Cevap genelde bir şemadır. Buradaki ise bir kayıt.

everybyte, sıfırdan yazılmış bir DNS, TLS 1.3 ve HTTP istemcisiyle gerçek bir sayfa yüklüyor, bütün byte’ları saklıyor ve yolculuğu adım adım geri oynatıyor: klavyenin Enter için gönderdiği sekiz byte’tan, sayfayı çizen küçük tarayıcı motoruna kadar. Hangi byte’ın üstüne gelirsen ne işe yaradığını söylüyor.

**[Oynatıcıyı aç](https://r00twr3nch.github.io/everybyte/)** ya da istediğin siteyi kendi terminalinden yükle. Node 22 veya üstü yeterli, başka bir şey kurman gerekmiyor:

```sh
npx github:r00twr3nch/everybyte example.com --lang tr          # hikâye, terminalinde
npx github:r00twr3nch/everybyte example.com --lang tr --open   # aynı yolculuk, oynatıcıda
```

[English](README.md)

## Denemeye değer dört şey

**Şifrelemeyi boz.** *Nihayet asıl soru* adımında, kaydedilmiş isteğin tek bir bitini çevirebilirsin. Tarayıcın bütününü çözmeyi reddeder, çünkü her kaydın sonundaki etiket tam da bunun için var.

**Sertifikayı kendin denetle.** *Kimsin sen?* adımı, siteden kök sertifikaya kadar zinciri izliyor ve her imzayı senin sekmende doğruluyor.

**Kaydı Wireshark’ta aç.** İndirdiğin `.pcapng` dosyasının içinde oturum anahtarları da var, yani dosya şifresi çözülmüş olarak açılıyor.

**Tartışmayı bitir.** Komutu çökmüş bir siteye yönelt, hangi katmanın pes ettiğini söylesin. Bazen suçlu gerçekten DNS değildir.

## Ne kayıt, ne değil

Oynatıcıdaki her paketin üstünde iki etiketten biri var.

**Kaydedilmiş byte’lar** ağdan gerçekten geçti ya da geçen byte’ların şifresi çözülünce ortaya çıktı. DNS mesajları, bütün TLS kayıtları ve HTTP’nin tamamı böyle.

**Yeniden kurulmuş byte’ları** işletim sistemi sıradan programlara göstermiyor: IP ve TCP başlıkları ile klavyenin raporu. everybyte bunları gerçek adreslerden, portlardan, boyutlardan ve zamanlardan yeniden kuruyor, sağlama toplamlarını da hesaplıyor.

Ana sayfadaki kayıtları [bir GitHub Actions işi](.github/workflows/record.yml) alıyor ve depoya kendisi ekliyor. AES, SHA-2, eliptik eğriler ve RSA platformun WebCrypto’sundan geliyor. Anahtar türetme, kayıt katmanı, el sıkışma ve sertifika çözümleme ise burada yazıldı.

## Nasıl denetleniyor

- Her kayıttaki her alanın iki dilde de bir açıklaması olmak zorunda, yoksa testler geçmiyor.
- CI bütün adımları Chromium, Firefox ve WebKit’te geziyor, hem masaüstü hem telefon boyutunda.
- [Bir tarama](.github/workflows/survey.yml) bilinen 46 adresi GitHub’ın makinesinden yüklüyor. 24 Aralık 2026’da 42’si hikâyesini baştan sona anlattı. Kalan dördü nedenini söyledi: üçü TLS 1.2’de kalmış, biri ise hiç yok.
- Anahtar çizelgesi RFC 8448 ve NIST’in örnekleriyle, el sıkışma OpenSSL’e karşı sınanıyor.

## Neyi yapmıyor

- **Yalnızca TLS 1.3.** 1.2’de kalmış bir sunucu için açık bir mesaj veriyor ve duruyor.
- **Yalnızca HTTP/1.1.** HTTP/2 ve 3 [yol haritasında](ROADMAP.md).
- **Tek istek.** Gerçek bir tarayıcı stilleri, betikleri ve görselleri de ister. everybyte onları listeleyip duruyor.
- **1996 model bir tarayıcı motoru.** Bloklar, metin, tablolar ve gerçek bir CSS kademesi var; flexbox, grid ve betik yok.
- **Üretim için değil.** Okunsun diye yazıldı. Bkz. [SECURITY.md](SECURITY.md).

## Katkı

En değerli katkı daha iyi bir cümle. Bütün açıklamalar [`src/web/content`](src/web/content) klasöründe, yeni bir dil de tek bir dosya demek. Ayrıntılar [CONTRIBUTING.md](CONTRIBUTING.md) içinde.

Lisans: [MIT](LICENSE). Yazı tipi [Recursive](https://github.com/arrowtype/recursive), [SIL Open Font License](src/web/fonts/OFL.txt) ile.
