import {useState} from 'react';
import {api} from '../api/axios';
import {useNavigate} from 'react-router-dom';
import {useAuth} from '../context/AuthProvider';

const Login = () => {

    const navigate = useNavigate();
    const {setAuth} = useAuth();
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [error, setError] = useState('');
    const [isLoading, setIsLoading] = useState(false);

    const handleSubmit = async (e) => {
        e.preventDefault();
        setError('');
        setIsLoading(true);
        
        try {
            const res = await api.post('/api/v1/users/login', {email, password});
            
            if (res.data?.data?.user) {
                setAuth({ user: res.data.data.user });
            }
            
            navigate('/');
        } catch (err) {
            const errorMessage = err?.response?.data?.message || 'Login failed. Please try again.';
            setError(errorMessage);
            console.log(err);
        } finally {
            setIsLoading(false);
        }
    }

    return (
        <>
        <h1> Login Page </h1>
        <form onSubmit={handleSubmit}>
            {error && <div style={{color: 'red', marginBottom: '10px'}}>{error}</div>}
            <input 
                type="email" 
                placeholder="Enter your email" 
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
            />
            <input 
                type="password" 
                placeholder="Enter your password" 
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
            />
            <button type="submit" disabled={isLoading}>
                {isLoading ? 'Logging in...' : 'Login'}
            </button>
        </form>
        </>
    )
}

export default Login;