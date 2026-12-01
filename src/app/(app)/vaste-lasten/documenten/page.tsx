import { redirect } from "next/navigation";

export default function DocumentsIndex() {
  redirect("/vaste-lasten?tab=documenten");
}
