"use strict";
// 44.8A/2: Grup islemleri zaten DB'de yazilmisken, sadece etkilenen
// yetkili kisilere Flutter protokolunun anlik olaylarini yollar.
function grupBildirimleriOlustur({db,aktifler,gonder}) {
    const alici=(id,ev)=>{const socket=aktifler.get(id);if(socket)gonder(socket,ev);};
    const durum=(gid)=>gid?db.grupDurumuGetir(gid):null;
    const uuid=(username)=>db.kullaniciGetir(username)?.user_id||null;
    const resim=(grup)=>grup?{
        groupId:grup.groupId,groupName:grup.groupName,
        members:grup.members.map(m=>uuid(m.username)).filter(Boolean),
        owners:grup.owners.map(uuid).filter(Boolean),
        createdBy:uuid(grup.createdBy)
    }:null;
    function davetGonder(d) {
        if(!d)return;
        const davetliId=d.inviteeId||uuid(d.invitee);
        const davetEdenId=d.invitedById||uuid(d.inviter);
        if (!davetliId||!davetEdenId) return;
        const ad=db.kullaniciGetirById(davetEdenId)?.username;
        alici(davetliId,{type:"group_invitation",groupId:d.groupId,
            groupName:d.groupName,invitationId:d.invitationId||d.inviteId,
            invitedBy:davetEdenId,invitedByUsername:ad||undefined,
            expiresAt:d.expiresAt});
    }
    function oncekiDurumu(p,kimlik) {
        if(p.type==="group_invitation_response") {
            const d=db.bekleyenDavetleriGetir(kimlik.username).find(x=>x.inviteId===p.invitationId);
            return {group:d?durum(d.groupId):null};
        }
        if(p.groupId) {
            const group=durum(p.groupId);
            const invites=p.type==="group_delete" && group ? db.tumKullanicilariGetir().flatMap(u=>
                db.bekleyenDavetleriGetir(u.username).filter(d=>d.groupId===p.groupId)
                    .map(d=>({inviteeId:u.user_id}))) : [];
            return {group,invites};
        }
        return {group:null};
    }
    function degisikligiIlet(p,kimlik,yanit,onceki={}) {
        const code=yanit.code;
        const d=yanit.data||{};
        if(code==="GROUP_CREATED") {
            const g=resim(durum(d.group?.groupId));
            if(g) for(const id of g.members)alici(id,{type:"group_added",...g});
            for(const inv of d.invitations||[])davetGonder(inv);
            return;
        }
        if(code==="GROUP_INVITED") {davetGonder(d.invitation);return;}
        if(code==="INVITATION_HANDLED" && p.action==="reject") {
            const gid=onceki.group?.groupId;
            if(gid)alici(kimlik.userId,{type:"group_invitation_cancelled",groupId:gid});
            return;
        }
        if(code==="GROUP_DELETED") {
            const gid=d.groupId||onceki.group?.groupId;
            for(const id of resim(onceki.group)?.members||[])alici(id,{type:"group_deleted",groupId:gid});
            for(const v of onceki.invites||[])alici(v.inviteeId,{type:"group_invitation_cancelled",groupId:gid});
            return;
        }
        const gid=d.group?.groupId||d.groupId||p.groupId||onceki.group?.groupId;
        if(!gid || !["INVITATION_HANDLED","GROUP_MEMBER_ADDED","GROUP_MEMBER_REMOVED",
            "GROUP_OWNER_ADDED","GROUP_LEFT"].includes(code))return;
        const simdi=resim(durum(gid));
        if(!simdi)return;
        const oncekiUyeler=resim(onceki.group)?.members||[];
        const yeniUyeler=new Set(simdi.members);
        for(const id of new Set([...oncekiUyeler,...simdi.members])) {
            alici(id,{type:!oncekiUyeler.includes(id)&&yeniUyeler.has(id)?"group_added":"group_updated",...simdi});
        }
    }
    function bekleyenDavetleriIlet(username) {
        for(const d of db.bekleyenDavetleriGetir(username)) {
            davetGonder({inviteId:d.inviteId,groupId:d.groupId,groupName:d.groupName,
                inviter:d.inviter,invitee:d.invitee,expiresAt:d.expiresAt});
        }
    }
    return {oncekiDurumu,degisikligiIlet,bekleyenDavetleriIlet};
}
module.exports={grupBildirimleriOlustur};
