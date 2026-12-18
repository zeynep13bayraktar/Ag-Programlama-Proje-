const WebSocket = require("ws");
const readLine = require("node:readline");
const { randomUUID } = require("node:crypto");
const kullaniciAdi = process.argv[2]; //argv[0]->node.js çalıştırılabilir dosyasının yolu
//argv[1]->istemci.js -yani bu-dsosyasının yolu , argv[2]->kullanıcı adı :p
let istemci;
let sonOzelPaket = null;

const terminal = readLine.createInterface({
    input: process.stdin,
    output: process.stdout
});

const gorulenMesajlar = new Set();


function ackGonder(messageId) 
{

    if (istemci && istemci.readyState === WebSocket.OPEN) 
    {

        istemci.send(JSON.stringify({
            type: "message_ack",
            messageId: messageId
        }));
    }
}



function mesajTekrarMi(messageId) 
{

    if (gorulenMesajlar.has(messageId)) 
    {
        return true;
    }

    gorulenMesajlar.add(messageId);

    const temizleme = setTimeout(() => {
        gorulenMesajlar.delete(messageId);
    }, 10 * 60 * 1000);

    temizleme.unref();

    return false;
}


function baglan() {

    console.log("Sunucuya baglaniliyor...");

    istemci = new WebSocket("ws://localhost:8080");

    istemci.on("open", () => {

        console.log("Sunucuya Baglandik UwU");

        const kayitPaketi = {
            type: "register",
            username: kullaniciAdi
        };

        istemci.send(JSON.stringify(kayitPaketi));
    });

    istemci.on("message", (veri) => {

        const metin = veri.toString();
        

        let cevap;

        try 
        {
            cevap = JSON.parse(metin);
        } 
        catch(hata) 
        {
            console.log("\nGelen mesaj:", metin);
            return;
        }

        

        if (cevap && cevap.type === "group_message") 
        {

            if (typeof cevap.messageId !== "string" ||
                typeof cevap.groupId !== "string" ||
                typeof cevap.sender !== "string" ||
                typeof cevap.content !== "string") 
            {

                console.log("Gecersiz grup mesaji paketi!");
                return;
            }

            if (mesajTekrarMi(cevap.messageId)) 
            {
                ackGonder(cevap.messageId);
                return;
            }

            console.log("\n[GRUP: " + cevap.groupId + "] " +
                        cevap.sender + ": " + cevap.content);

            console.log("Mesaj ID:", cevap.messageId);

            ackGonder(cevap.messageId);


            return;
        }



        if (cevap &&
            cevap.type === "group_invitation_cancelled") 
        {

            console.log("\nGRUP DAVETI IPTAL EDILDI!");
            console.log("Grup:", cevap.groupId);

            if (cevap.reason === "group_deleted") 
            {

                console.log(
                    "Grup silindigi icin davet artik gecerli degil."
                );
            }
            else if (cevap.reason === "owner_left") 
            {

                console.log(
                    "Daveti gonderen owner ayrildigi icin davet iptal edildi."
                );
            }

            return;
        }


        if (cevap && cevap.type === "invite_settings") {

            console.log(
                "\nGrup daveti zorunlulugu: " +
                (cevap.enabled ? "ACIK" : "KAPALI")
            );

            return;
        }


        if (cevap && cevap.type === "group_invitation_result") 
        {

            if (cevap.status === "rejected") 
            {

                console.log(
                    "\n" + cevap.username +
                    ", " + cevap.groupId +
                    " grup davetini reddetti!"
                );
            }

            return;
        }


        if (cevap && cevap.type === "group_invitation") 
        {

            console.log("\nYENI GRUP DAVETI!");
            console.log("Grup:", cevap.groupId);
            console.log("Davet eden:", cevap.invitedBy);
            console.log("Davet ID:", cevap.invitationId);

            return;
        }


        if (cevap && cevap.type === "group_deleted") 
        {

            console.log(
                "\n" + cevap.groupId + " grubu silindi!"
            );

            console.log(
                "Grubu silen: " + cevap.deletedBy
            );

            return;
        }


        if (cevap && cevap.type === "group_updated") 
        {


            if (cevap.groupUuid) 
            {
                console.log("Grup UUID:", cevap.groupUuid);
            } 


            if (cevap.action === "member_left") 
            {

                console.log(
                    "\n" + cevap.username +
                    ", " + cevap.groupId + " grubundan ayrildi!"
                );

                console.log(
                    "Guncel uyeler: " + cevap.members.join(", ")
                );


                if (cevap.newOwner) 
                {

                    console.log(
                        "Yeni grup owner'i: " + cevap.newOwner
                    );

                }

                if (Array.isArray(cevap.owners)) 
                {

                    console.log(
                        "Mevcut ownerlar: " + cevap.owners.join(", ")
                    );
                }

            }
            else if (cevap.action === "member_added") 
            {

                console.log(
                    "\n" + cevap.username +
                    ", " + cevap.groupId + " grubuna eklendi!"
                );

                console.log(
                    "Guncel uyeler: " + cevap.members.join(", ")
                );
            }
            else if (cevap.action === "member_removed") 
            {

                if (cevap.username === kullaniciAdi) 
                {

                    console.log(
                        "\n" + cevap.groupId +
                        " grubundan cikarildin!"
                    );

                } 
                else 
                {

                    console.log(
                        "\n" + cevap.username +
                        ", " + cevap.groupId +
                        " grubundan cikarildi!"
                    );

                    console.log(
                        "Guncel uyeler: " + cevap.members.join(", ")
                    );
                }
            }
            else if (cevap.action === "owner_added") 
            {

                console.log(
                    "\n" + cevap.username +
                    " yeni grup owner'i oldu!"
                );

                console.log(
                    "Ownerlar: " + cevap.owners.join(", ")
                );
            }



            return;
        }


        if (cevap && cevap.type === "private_message") 
        {

            if (typeof cevap.messageId !== "string" ||
                typeof cevap.sender !== "string" ||
                typeof cevap.content !== "string") 
            {

                console.log("Gecersiz ozel mesaj paketi!");
                return;
            }



            if (mesajTekrarMi(cevap.messageId)) 
            {

                ackGonder(cevap.messageId);

                return;
            }


            console.log("\n[OZEL] " + cevap.sender + ": " + cevap.content);

            console.log("Mesaj ID:", cevap.messageId);


            ackGonder(cevap.messageId);
            
  
            return;
        }


        if (cevap && cevap.type === "broadcast_message") 
        {

            if (typeof cevap.messageId !== "string" ||
                typeof cevap.sender !== "string" ||
                typeof cevap.content !== "string") 
            {

                console.log("Gecersiz genel mesaj paketi!");
                return;
            }


            if (mesajTekrarMi(cevap.messageId)) 
            {
                ackGonder(cevap.messageId);
                return;
            }

            console.log("\n[GENEL] " + cevap.sender +
                        ": " + cevap.content);

            console.log("Mesaj ID:", cevap.messageId);


            ackGonder(cevap.messageId); 

           


            return;
        }



        if (cevap && cevap.type === "delivery_receipt") 
        {

            console.log("\nMESAJ TESLIM EDILDI!");
            console.log("Mesaj ID:", cevap.messageId);
            console.log("Alici:", cevap.recipient);

            return;
        }



        if (cevap && cevap.type === "delivery_status") 
        {

            if (cevap.status === "unconfirmed") 
            {

                console.log("\nMESAJ TESLIMI DOGRULANAMADI!");

                console.log("Mesaj ID:", cevap.messageId);

                console.log("Alici:", cevap.recipient);


                if (cevap.reason === "recipient_disconnected") 
                {
                    console.log("Neden: Alicinin baglantisi kesildi.");
                }

            }

            return;
        }




        if (cevap && cevap.type === "user_list"
            && Array.isArray(cevap.users)) 
        {

            console.log("\nCevrimici kullanicilar:");

            cevap.users.forEach((ad) => {
                console.log("- " + ad);
            });

            return;
        }



        if (cevap && cevap.type === "group_added" &&
            typeof cevap.groupId === "string" &&
            Array.isArray(cevap.members)) 
        {

            console.log("\nYeni bir gruba eklendin!");

            console.log("Grup adi:", cevap.groupId);
            if (cevap.groupUuid) 
            {
                console.log("Grup UUID:", cevap.groupUuid);
            }
            console.log("Grubu olusturan:", cevap.createdBy);
            console.log("Uyeler:", cevap.members.join(", "));
            if (Array.isArray(cevap.owners)) 
            {
                console.log("Ownerlar:", cevap.owners.join(", "));
            }

            return;
        }



        if (cevap && cevap.type === "error") 
        {
            console.log("HATA KODU:", cevap.code);
            console.log("Aciklama:", cevap.message);

            return;
        }

        if (cevap && cevap.type === "success") 
        {
            console.log("\nISLEM BASARILI!");
            console.log("Kod:", cevap.code);
            console.log("Aciklama:", cevap.message);
            return;
        }


        console.log("\nGelen mesaj:", metin);
    });

    istemci.on("error", (hata) => {
        console.log("Baglanti hatasi:", hata.message);
    });

    istemci.on("close", (kod) => {

        console.log("Sunucu ile baglanti kesildi.");

        if (kod === 1008) 
        {
            console.log("Sunucu baglantiyi reddetti. Tekrar denenmeyecek.");
            terminal.close();
            return;
        }

        console.log("3 saniye sonra tekrar baglanilacak...");

        setTimeout(baglan, 3000);
    });
}





terminal.on("line", (mesaj) => {
        
        if(!istemci || istemci.readyState !== WebSocket.OPEN)
        {
            console.log("heyy! Sunucuya bagli dehilsin! ");
            return;
        }

        const metin = mesaj.trim();

        if(!metin)
        {
            return;
        }


        if (metin === "/retry") 
        {

            if (!sonOzelPaket) 
            {
                console.log("Tekrarlanacak ozel mesaj yok!");
                return;
            }

            istemci.send(JSON.stringify(sonOzelPaket));

            console.log("Ayni mesaj paketi tekrar gonderildi.");
            return;
        }


        if (metin.startsWith("/") &&
            !/^\/(users|retry|to|group|block|unblock)(?:\s|$)/.test(metin)) 
        {

            console.log("Bilinmeyen komut: " + metin);
            return;
        }


        let paket;

        if(metin === "/users")
        {
            paket = {
                type: "list_users"
            };

        }
        else if (metin === "/block" || metin.startsWith("/block ")) 
        {

            const parcalar = metin.split(/\s+/);

            if (parcalar.length !== 2) 
            {
                console.log("Kullanim: /block kullaniciAdi");
                return;
            }

            paket = {
                type: "block_user",
                username: parcalar[1]
            };
        }
        else if (metin === "/unblock" || metin.startsWith("/unblock ")) 
        {

            const parcalar = metin.split(/\s+/);

            if (parcalar.length !== 2) 
            {
                console.log("Kullanim: /unblock kullaniciAdi");
                return;
            }

            paket = {
                type: "unblock_user",
                username: parcalar[1]
            };
        }
        else if(metin.startsWith("/group "))
        {
            const parcalar = metin.split(/\s+/);
            const islem = parcalar[1];

            if (islem === "create") 
            {

                if (parcalar.length < 5) 
                {
                    console.log("Kullanim: /group create grupAdi uye1 uye2");
                    return;
                }

                paket = {
                    type: "group_create",
                    groupId: parcalar[2],
                    members: parcalar.slice(3)
                };

            } 
            else if (islem === "send")
            {

                const grupAdi = parcalar[2];
                const icerik = parcalar.slice(3).join(" ").trim();

                if (!grupAdi || !icerik) 
                {
                    console.log("Kullanim: /group send grupAdi mesaj");
                    return;
                }

                paket = {
                    type: "group_message",
                    groupId: grupAdi,
                    content: icerik
                };

            } 
            else if (parcalar[1] === "leave") 
            {

                paket = {
                    type: "group_leave",
                    groupId: parcalar[2]
                };
            }
            else if (parcalar[1] === "add") 
            {

                paket = {
                    type: "group_add",
                    groupId: parcalar[2],
                    username: parcalar[3]
                };
            }
            else if (parcalar[1] === "remove") 
            {

                paket = {
                    type: "group_remove",
                    groupId: parcalar[2],
                    username: parcalar[3]
                };
            }
            else if (parcalar[1] === "delete") 
            {

                paket = {
                    type: "group_delete",
                    groupId: parcalar[2]
                };
            }
            else if (parcalar[1] === "promote") 
            {
                paket = {
                    type: "group_promote",
                    groupId: parcalar[2],
                    username: parcalar[3]
                };
            }
            else if (parcalar[1] === "invite") 
            {

                const secim = parcalar[2];

                if (parcalar.length !== 3 ||
                    !["on", "off", "status"].includes(secim)) 
                {

                    console.log(
                        "Kullanim: /group invite on|off|status"
                    );
                    return;
                }

                paket = {
                    type: "invite_settings",
                    action: secim === "status" ? "get" : "set"
                };

                if (secim !== "status") 
                {
                    paket.enabled = secim === "on";
                }
            }
            else if (parcalar[1] === "accept" ||
                    parcalar[1] === "reject") 
            {

                if (parcalar.length !== 3) 
                {
                    console.log(
                        "Kullanim: /group accept|reject davetId"
                    );
                    return;
                }

                paket = {
                    type: "group_invitation_response",
                    action: parcalar[1],
                    invitationId: parcalar[2]
                };
            }
            else 
            {
                console.log("Bilinmeyen grup komutu!");
                return;
            }

            

        }
        else if(metin === "/to" || metin.startsWith("/to "))
        {
            const parcalar = metin.split(" ");
            const aliciAdi = parcalar[1];
            const icerik = parcalar.slice(2).join(" ").trim();

            if(!aliciAdi || !icerik)
            {
                console.log("Kullanim: /to kullaniciAdi mesaj ");
                return;
            }

            paket = {
                type: "private_message",
                recipient: aliciAdi,
                content: icerik
            };

        }
        else 
        {
            paket = {
                type: "broadcast",
                content: metin
            };
        }



        if (!paket || typeof paket !== "object") 
        {
            console.log("Gecersiz veya eksik komut!");
            return;
        }


        if (paket.type === "private_message") 
        {
            paket.clientMessageId = randomUUID();
            sonOzelPaket = { ...paket };
        }

        
        istemci.send(JSON.stringify(paket));

    });




baglan();


