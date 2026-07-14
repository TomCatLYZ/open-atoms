import { AuthForm } from "@/modules/auth/components/auth-form";

export const metadata = {
  title: "Sign in - Atoms",
};

export default function LoginPage() {
  return (
    <div className="flex flex-1 items-center justify-center p-6">
      <AuthForm mode="sign-in" />
    </div>
  );
}
