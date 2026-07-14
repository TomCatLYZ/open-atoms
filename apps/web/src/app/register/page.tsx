import { AuthForm } from "@/modules/auth/components/auth-form";

export const metadata = {
  title: "Sign up - Atoms",
};

export default function RegisterPage() {
  return (
    <div className="flex flex-1 items-center justify-center p-6">
      <AuthForm mode="sign-up" />
    </div>
  );
}
