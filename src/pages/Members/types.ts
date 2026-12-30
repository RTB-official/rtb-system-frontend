export type Member = {
    id: string;
    name: string;
    username: string;
    team: string;
    role: string;
    email: string;
    avatarEmail: string;
    phone: string;
    address1: string;
    address2: string;
    joinDate: string;
    birth: string;
    passportNo: string;
    passportLastName: string;
    passportFirstName: string;
    passportExpiry: string;
    passportExpiryISO: string;
    profilePhotoBucket: string;
    profilePhotoPath: string;
    profilePhotoName: string;
    passportPhotoBucket: string;
    passportPhotoPath: string;
    passportPhotoName: string;
    signatureBucket: string;
    signaturePath: string;
    signatureName: string;
};

export type MemberEditPayload = {
    name: string;
    email: string;
    phone: string;
    address: string;
    team: string;
    position: string;
    joinDate: string;
    birthDate: string;
    passportLastName: string;
    passportFirstName: string;
    passportNo: string;
    passportExpiry: string;
    portSafetyLoginId?: string;
    portSafetyPassword?: string;
    profilePhotoFile?: File | null;
    passportPhotoFile?: File | null;
    signatureFile?: File | null;
    removeProfilePhoto?: boolean;
    removePassportPhoto?: boolean;
    removeSignature?: boolean;
};

export type MembersTab = "ALL" | "ADMIN" | "STAFF";

export type MemberSection = { role: string; members: Member[] };
